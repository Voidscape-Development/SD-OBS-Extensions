import streamDeck, { action } from "@elgato/streamdeck";

import { connectionManager } from "../obs/connection-manager";
import type { DataSourceResult, FilterValueSettings } from "../obs/types";
import { filterItems, notice } from "./property-inspector";
import { StateAction, type ActionState } from "./state-action";

/** A filter's settings with its defaults filled in, since OBS only reports what differs from them. */
async function readFilter(instanceId: string, settings: FilterValueSettings) {
	const { sourceName, sourceUuid, filterName } = settings;
	if (!sourceName || !filterName) {
		throw new Error("This action has no filter selected.");
	}

	const ref = { ...(sourceUuid ? { sourceUuid } : { sourceName }), filterName };
	const filter = await connectionManager.call(instanceId, "GetSourceFilter", ref);
	const { defaultFilterSettings } = await connectionManager.call(instanceId, "GetSourceFilterDefaultSettings", {
		filterKind: filter.filterKind,
	});

	return {
		ref,
		filter,
		defaults: defaultFilterSettings,
		values: { ...defaultFilterSettings, ...filter.filterSettings },
	};
}

/** Digits after the point in the step, so 0.1 steps never show 0.30000000000000004. */
function precision(step: string | undefined): number {
	return step?.split(".")[1]?.length ?? 0;
}

/**
 * Turns one numeric setting of a filter up and down on a dial — a gain
 * filter's level, a colour correction's opacity, anything with a number in it.
 *
 * Pressing puts the setting back to its default. The touchscreen shows the
 * value, a bar when bounds are set, and whether the filter is on. OBS reports
 * changes made elsewhere through `SourceFilterSettingsChanged`, so dragging the
 * slider in OBS moves the dial's display too.
 */
@action({ UUID: "dev.voidscape.obs-extensions.filter-value" })
export class ObsFilterValueAction extends StateAction<FilterValueSettings> {
	constructor() {
		super("imgs/actions/filter-value", ["SourceFilterSettingsChanged", "SourceFilterEnableStateChanged"], false);
	}

	protected override async read(instanceId: string, settings: FilterValueSettings): Promise<ActionState> {
		const { filter, values } = await readFilter(instanceId, settings);
		const value = Number(values[settings.setting ?? ""]);
		const [min, max] = [Number(settings.min), Number(settings.max)];
		const bounded = settings.min && settings.max && max > min;

		return {
			on: filter.filterEnabled,
			text: Number.isFinite(value) ? value.toFixed(precision(settings.step)) : "—",
			feedback: {
				title: settings.setting,
				indicator: bounded ? { value: ((value - min) / (max - min)) * 100, enabled: true } : { enabled: false },
			},
		};
	}

	/** Back to the filter's default. */
	protected override async press(instanceId: string, settings: FilterValueSettings): Promise<void> {
		const { ref, defaults } = await readFilter(instanceId, settings);
		await this.#write(instanceId, ref, settings, Number(defaults[settings.setting ?? ""]));
	}

	protected override async turn(instanceId: string, settings: FilterValueSettings, ticks: number): Promise<void> {
		const { ref, values } = await readFilter(instanceId, settings);
		const step = Number(settings.step) || 1;
		let next = Number(values[settings.setting ?? ""]) + ticks * step;

		if (settings.min) next = Math.max(Number(settings.min), next);
		if (settings.max) next = Math.min(Number(settings.max), next);

		await this.#write(instanceId, ref, settings, Number(next.toFixed(precision(settings.step))));
	}

	async #write(instanceId: string, ref: object, settings: FilterValueSettings, value: number): Promise<void> {
		if (!settings.setting || !Number.isFinite(value)) {
			throw new Error("This action has no numeric filter setting selected.");
		}

		await connectionManager.call(instanceId, "SetSourceFilterSettings", {
			...(ref as { filterName: string }),
			filterSettings: { [settings.setting]: value },
			overlay: true,
		});
	}

	protected override async items(name: string, settings: FilterValueSettings): Promise<DataSourceResult | undefined> {
		if (name === "filters") {
			return filterItems(settings);
		}

		if (name !== "settings") {
			return super.items(name, settings);
		}

		const { instanceId } = settings;
		if (!instanceId || !connectionManager.isConnected(instanceId)) {
			return notice("Connect to an OBS instance first");
		}

		try {
			const { values } = await readFilter(instanceId, settings);
			const numeric = Object.keys(values)
				.filter((key) => typeof values[key] === "number")
				.sort();

			return numeric.length > 0
				? numeric.map((key) => ({ label: key, value: key }))
				: notice("That filter has no numeric settings");
		} catch (err) {
			streamDeck.logger.error("Failed to read OBS filter settings.", err);
			return notice("Select a filter first");
		}
	}
}
