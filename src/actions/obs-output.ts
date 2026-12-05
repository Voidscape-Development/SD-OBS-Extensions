import { action } from "@elgato/streamdeck";

import { connectionManager } from "../obs/connection-manager";
import type { OutputSettings } from "../obs/types";
import { StateAction, type ActionState } from "./state-action";

/** How each output is read and toggled; only streaming and recording run a clock. */
const OUTPUTS = {
	stream: { status: "GetStreamStatus", toggle: "ToggleStream", timed: true },
	record: { status: "GetRecordStatus", toggle: "ToggleRecord", timed: true },
	replay: { status: "GetReplayBufferStatus", toggle: "ToggleReplayBuffer", timed: false },
	virtualcam: { status: "GetVirtualCamStatus", toggle: "ToggleVirtualCam", timed: false },
} as const;

/** `3723000` → `1:02:03`, `83000` → `1:23`. */
function formatDuration(ms: number): string {
	const total = Math.floor(ms / 1000);
	const [h, m, s] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60];
	const pad = (n: number): string => String(n).padStart(2, "0");

	return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/**
 * Starts and stops streaming, recording, the replay buffer or the virtual
 * camera, and shows whether it is running; streaming and recording can also
 * show how long they have been running for.
 */
@action({ UUID: "dev.voidscape.obs-extensions.output" })
export class ObsOutputAction extends StateAction<OutputSettings> {
	constructor() {
		super("imgs/actions/output", [
			"StreamStateChanged",
			"RecordStateChanged",
			"ReplayBufferStateChanged",
			"VirtualcamStateChanged",
		]);
	}

	protected override async read(instanceId: string, settings: OutputSettings): Promise<ActionState> {
		const output = OUTPUTS[settings.output ?? "stream"];
		const status = await connectionManager.call(instanceId, output.status);
		const duration = "outputDuration" in status ? status.outputDuration : 0;
		const paused = "outputPaused" in status && status.outputPaused;

		const timed = output.timed && settings.hideDuration !== true;
		const text = timed && status.outputActive ? `${paused ? "❚❚ " : ""}${formatDuration(duration)}` : "";

		return { on: status.outputActive, text: timed ? text : undefined };
	}

	protected override async press(instanceId: string, settings: OutputSettings): Promise<void> {
		await connectionManager.call(instanceId, OUTPUTS[settings.output ?? "stream"].toggle);
	}

	/** Once a second keeps the clock ticking; it costs one small request. */
	protected override pollInterval(settings: OutputSettings): number | undefined {
		return OUTPUTS[settings.output ?? "stream"].timed && settings.hideDuration !== true ? 1000 : undefined;
	}
}
