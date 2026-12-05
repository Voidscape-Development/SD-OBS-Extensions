import streamDeck, { type DialAction, type KeyAction, type SingletonAction } from "@elgato/streamdeck";

import { connectionManager } from "../obs/connection-manager";
import { getFilterIdentity, listFilters, listSources } from "../obs/sources";
import {
	DIAL_INTERACTIONS,
	type DataSourceItem,
	type DataSourceResult,
	type SourceScope,
	type SourceScopedSettings,
} from "../obs/types";
import { interactionKey } from "./dial";

/**
 * Dropdown contents and the odd shared chore, for the actions whose property
 * inspectors ask OBS the same questions.
 */

/** Shown in place of a dropdown's contents when it cannot be populated. */
export function notice(label: string): DataSourceItem[] {
	return [{ label, value: "", disabled: true }];
}

/** Every configured instance, for the instance dropdown. */
export function instanceItems(): DataSourceItem[] {
	return connectionManager.getInstances().map((instance) => ({ label: instance.name, value: instance.id }));
}

/** Inputs and scenes on the selected instance, grouped and alphabetical; or only one of the two. */
export async function sourceItems(scope: SourceScope, only?: "inputs" | "scenes"): Promise<DataSourceResult> {
	const { instanceId } = scope;
	if (!instanceId || !connectionManager.isConnected(instanceId)) {
		return notice("Connect to an OBS instance first");
	}

	try {
		const sources = await listSources(instanceId);
		if (sources.length === 0) {
			return notice("No sources found");
		}

		const inputs = sources.filter((source) => !source.isScene);
		const scenes = sources.filter((source) => source.isScene);
		const result: DataSourceResult = [];

		if (inputs.length > 0 && only !== "scenes") {
			result.push({ label: "Sources", children: inputs.map((source) => ({ label: source.name, value: source.name })) });
		}

		if (scenes.length > 0 && only !== "inputs") {
			result.push({ label: "Scenes", children: scenes.map((scene) => ({ label: scene.name, value: scene.name })) });
		}

		return result;
	} catch (err) {
		streamDeck.logger.error("Failed to list OBS sources.", err);
		return notice("Could not load sources");
	}
}

/** Filters on the selected source. */
export async function filterItems(scope: SourceScope): Promise<DataSourceResult> {
	const { instanceId, sourceName, sourceUuid } = scope;
	if (!instanceId || !connectionManager.isConnected(instanceId)) {
		return notice("Connect to an OBS instance first");
	}

	if (!sourceName) {
		return notice("Select a source first");
	}

	try {
		const filters = await listFilters(instanceId, { name: sourceName, uuid: sourceUuid });
		if (filters.length === 0) {
			return notice("That source has no filters");
		}

		return filters.map((filter) => ({ label: filter.name, value: filter.name }));
	} catch (err) {
		streamDeck.logger.error("Failed to list OBS filters.", err);
		return notice("Could not load filters");
	}
}

/**
 * Keeps an action's stored sources and filters pointed at the same objects in
 * OBS, whatever they have since been renamed to.
 *
 * A name that still exists in OBS wins, since that is what the user last
 * picked; its UUID is stored alongside it. A name that no longer exists is
 * looked up by the stored UUID instead, and the new name written back, so a
 * rename in OBS leaves the action working and its dropdowns showing the
 * truth. Filters need the companion plugin for this, because obs-websocket
 * never reports a filter's UUID.
 *
 * Every assignment is visited, a key's unprefixed one and a dial's three, and
 * the result is written back in one go so it costs a single settings round
 * trip.
 */
export async function syncIdentities<T extends SourceScopedSettings>(
	target: KeyAction<T> | DialAction<T>,
	settings: T,
): Promise<void> {
	const { instanceId } = settings;
	if (!instanceId || !connectionManager.isConnected(instanceId)) {
		return;
	}

	const updates: Record<string, string> = {};
	const set = (key: string, value: string | undefined): void => {
		if (value && value !== settings[key]) {
			updates[key] = value;
		}
	};

	try {
		const sources = await listSources(instanceId);

		for (const interaction of [undefined, ...DIAL_INTERACTIONS]) {
			const key = (field: string): string => (interaction ? interactionKey(interaction, field) : field);

			const sourceName = settings[key("sourceName")];
			const sourceUuid = settings[key("sourceUuid")];
			if (typeof sourceName !== "string" || !sourceName) {
				continue;
			}

			const source =
				sources.find((candidate) => candidate.name === sourceName) ??
				sources.find((candidate) => candidate.uuid && candidate.uuid === sourceUuid);
			if (!source) {
				continue;
			}

			set(key("sourceName"), source.name);
			set(key("sourceUuid"), source.uuid);

			const filterName = settings[key("filterName")];
			if (typeof filterName !== "string" || !filterName || !connectionManager.hasCompanion(instanceId)) {
				continue;
			}

			const filter = await getFilterIdentity(instanceId, {
				sourceUuid: source.uuid,
				sourceName: source.name,
				filterName,
				filterUuid: settings[key("filterUuid")] as string | undefined,
			}).catch(() => undefined);

			set(key("filterName"), filter?.filterName);
			set(key("filterUuid"), filter?.filterUuid);
		}
	} catch {
		// Best effort; requests fall back to targeting by name.
		return;
	}

	// Only when something actually changed: writing settings comes straight
	// back as a settings event, which is where this is called from.
	if (Object.keys(updates).length > 0) {
		await target.setSettings({ ...settings, ...updates } as T);
	}
}

/** Re-syncs every action on screen whenever OBS reports a rename. */
export function syncOnRename<T extends SourceScopedSettings>(owner: SingletonAction<T>): void {
	for (const event of ["InputNameChanged", "SceneNameChanged", "SourceFilterNameChanged"] as const) {
		connectionManager.onObs(event, (instanceId) => {
			for (const current of owner.actions) {
				void current.getSettings().then((settings) => {
					if (settings.instanceId === instanceId) {
						return syncIdentities(current, settings);
					}
				});
			}
		});
	}
}
