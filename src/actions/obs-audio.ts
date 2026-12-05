import {
	action,
	type DidReceiveSettingsEvent,
	type WillAppearEvent,
	type WillDisappearEvent,
} from "@elgato/streamdeck";

import { connectionManager } from "../obs/connection-manager";
import type { AudioSettings, DataSourceResult } from "../obs/types";
import { sourceItems } from "./property-inspector";
import { StateAction, type ActionState } from "./state-action";

/** The range OBS's own volume fader covers, in decibels. */
const MIN_DB = -100;
const MAX_DB = 26;

/** The span the touchscreen's bars draw, in decibels; quieter reads as empty. */
const FLOOR_DB = -60;

/** Twenty meter events a second is more than a touchscreen needs. */
const METER_INTERVAL_MS = 100;

/** Decibels as a 0–100 bar position. */
function toPercent(db: number): number {
	return Math.round(Math.min(100, Math.max(0, ((db - FLOOR_DB) / -FLOOR_DB) * 100)));
}

function inputRef(settings: AudioSettings): { inputUuid: string } | { inputName: string } {
	if (!settings.sourceName) {
		throw new Error("This action has no audio source selected.");
	}

	return settings.sourceUuid ? { inputUuid: settings.sourceUuid } : { inputName: settings.sourceName };
}

/**
 * Mutes and unmutes an audio source, and shows whether it is live.
 *
 * On a dial, turning sets the volume, pressing mutes, and the touchscreen
 * draws the volume and a live level meter. The meter needs obs-websocket's
 * high-volume `InputVolumeMeters` event, which is only subscribed to on an
 * instance while one of these dials is on screen.
 */
@action({ UUID: "dev.voidscape.obs-extensions.audio" })
export class ObsAudioAction extends StateAction<AudioSettings> {
	/** Settings of each dial on screen, so meter events need no round trip to read them. */
	readonly #dials = new Map<string, AudioSettings>();
	readonly #meterSent = new Map<string, number>();

	constructor() {
		super("imgs/actions/audio", ["InputMuteStateChanged", "InputVolumeChanged"], false);
		connectionManager.onObs("InputVolumeMeters", (instanceId, { inputs }) => void this.#drawMeters(instanceId, inputs));
	}

	protected override async read(instanceId: string, settings: AudioSettings, isDial: boolean): Promise<ActionState> {
		const ref = inputRef(settings);
		const { inputMuted } = await connectionManager.call(instanceId, "GetInputMute", ref);
		if (!isDial) {
			return { on: !inputMuted };
		}

		const { inputVolumeDb } = await connectionManager.call(instanceId, "GetInputVolume", ref);
		return {
			on: !inputMuted,
			text: inputMuted ? "Muted" : `${inputVolumeDb.toFixed(1)} dB`,
			feedback: { title: settings.sourceName, volume: toPercent(inputVolumeDb) },
		};
	}

	protected override async press(instanceId: string, settings: AudioSettings): Promise<void> {
		await connectionManager.call(instanceId, "ToggleInputMute", inputRef(settings));
	}

	protected override async turn(instanceId: string, settings: AudioSettings, ticks: number): Promise<void> {
		const ref = inputRef(settings);
		const { inputVolumeDb } = await connectionManager.call(instanceId, "GetInputVolume", ref);

		// Below the fader's floor OBS reports -inf; start from the floor.
		const current = Number.isFinite(inputVolumeDb) ? inputVolumeDb : MIN_DB;
		const step = Number(settings.step) || 1;
		const next = Math.min(MAX_DB, Math.max(MIN_DB, current + ticks * step));

		await connectionManager.call(instanceId, "SetInputVolume", { ...ref, inputVolumeDb: next });
	}

	protected override async items(name: string, settings: AudioSettings): Promise<DataSourceResult | undefined> {
		return name === "sources" ? sourceItems(settings, "inputs") : undefined;
	}

	/* --- Meters ----------------------------------------------------------- */

	override async onWillAppear(ev: WillAppearEvent<AudioSettings>): Promise<void> {
		this.#track(ev.action.id, ev.action.isDial() ? ev.payload.settings : undefined);
		await super.onWillAppear(ev);
	}

	override async onDidReceiveSettings(ev: DidReceiveSettingsEvent<AudioSettings>): Promise<void> {
		this.#track(ev.action.id, ev.action.isDial() ? ev.payload.settings : undefined);
		await super.onDidReceiveSettings(ev);
	}

	override onWillDisappear(ev: WillDisappearEvent<AudioSettings>): void {
		this.#track(ev.action.id, undefined);
		super.onWillDisappear(ev);
	}

	/** Records a dial coming, changing or going, and subscribes to meters to match. */
	#track(actionId: string, settings: AudioSettings | undefined): void {
		if (settings) {
			this.#dials.set(actionId, settings);
		} else {
			this.#dials.delete(actionId);
			this.#meterSent.delete(actionId);
		}

		const instances = [...this.#dials.values()].map((dial) => dial.instanceId).filter(Boolean) as string[];
		connectionManager.setMeters(new Set(instances));
	}

	async #drawMeters(instanceId: string, inputs: Record<string, unknown>[]): Promise<void> {
		const now = Date.now();

		for (const [actionId, settings] of this.#dials) {
			if (settings.instanceId !== instanceId || now - (this.#meterSent.get(actionId) ?? 0) < METER_INTERVAL_MS) {
				continue;
			}

			const input = inputs.find((candidate) =>
				settings.sourceUuid ? candidate.inputUuid === settings.sourceUuid : candidate.inputName === settings.sourceName,
			);
			if (!input) {
				continue;
			}

			// One [magnitude, peak, input peak] triple per channel; the loudest
			// channel's peak is what OBS's own meter tops out at.
			const levels = (input.inputLevelsMul as number[][] | undefined) ?? [];
			const peak = Math.max(0, ...levels.map((channel) => channel[1] ?? 0));

			this.#meterSent.set(actionId, now);
			const target = this.actions.find((candidate) => candidate.id === actionId);
			if (target?.isDial()) {
				await target.setFeedback({ meter: toPercent(20 * Math.log10(peak)) }).catch(() => undefined);
			}
		}
	}
}
