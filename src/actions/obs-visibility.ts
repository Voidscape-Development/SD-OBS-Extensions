import streamDeck, { action } from "@elgato/streamdeck";

import { connectionManager } from "../obs/connection-manager";
import type { DataSourceResult, VisibilitySettings } from "../obs/types";
import { notice, sourceItems } from "./property-inspector";
import { StateAction, type ActionState } from "./state-action";

/** The scene and item an action points at, as obs-websocket addresses them. */
function itemRef(settings: VisibilitySettings): { sceneUuid?: string; sceneName?: string; sceneItemId: number } {
	if (!settings.sourceName || !settings.sceneItemId) {
		throw new Error("This action has no scene item selected.");
	}

	return {
		...(settings.sourceUuid ? { sceneUuid: settings.sourceUuid } : { sceneName: settings.sourceName }),
		sceneItemId: Number(settings.sceneItemId),
	};
}

/**
 * Shows or hides a source within a scene, and shows which it currently is.
 *
 * Scene items are addressed by their id, which OBS keeps for the life of the
 * item, so renaming the source does not lose it. On a dial, turning left
 * hides, turning right shows, and pressing toggles.
 */
@action({ UUID: "dev.voidscape.obs-extensions.visibility" })
export class ObsVisibilityAction extends StateAction<VisibilitySettings> {
	constructor() {
		super("imgs/actions/visibility", ["SceneItemEnableStateChanged", "SceneItemRemoved"]);
	}

	protected override async read(instanceId: string, settings: VisibilitySettings): Promise<ActionState> {
		const { sceneItemEnabled } = await connectionManager.call(instanceId, "GetSceneItemEnabled", itemRef(settings));
		return { on: sceneItemEnabled, feedback: { value: sceneItemEnabled ? "Shown" : "Hidden" } };
	}

	protected override async press(instanceId: string, settings: VisibilitySettings): Promise<void> {
		const { on } = await this.read(instanceId, settings);
		await this.#set(instanceId, settings, !on);
	}

	protected override async turn(instanceId: string, settings: VisibilitySettings, ticks: number): Promise<void> {
		await this.#set(instanceId, settings, ticks > 0);
	}

	async #set(instanceId: string, settings: VisibilitySettings, enabled: boolean): Promise<void> {
		await connectionManager.call(instanceId, "SetSceneItemEnabled", {
			...itemRef(settings),
			sceneItemEnabled: enabled,
		});
	}

	protected override async items(name: string, settings: VisibilitySettings): Promise<DataSourceResult | undefined> {
		if (name === "sources") {
			return sourceItems(settings, "scenes");
		}

		if (name !== "items") {
			return undefined;
		}

		const { instanceId, sourceName, sourceUuid } = settings;
		if (!instanceId || !connectionManager.isConnected(instanceId)) {
			return notice("Connect to an OBS instance first");
		}

		if (!sourceName) {
			return notice("Select a scene first");
		}

		try {
			const { sceneItems } = await connectionManager.call(
				instanceId,
				"GetSceneItemList",
				sourceUuid ? { sceneUuid: sourceUuid } : { sceneName: sourceName },
			);

			// Listed top to bottom, the way the scene's source list shows them.
			const items = [...sceneItems]
				.sort((a, b) => Number(b.sceneItemIndex) - Number(a.sceneItemIndex))
				.map((item) => ({ label: String(item.sourceName), value: String(item.sceneItemId) }));

			return items.length > 0 ? items : notice("That scene has no sources");
		} catch (err) {
			streamDeck.logger.error("Failed to list OBS scene items.", err);
			return notice("Could not load the scene's sources");
		}
	}
}
