import { action } from "@elgato/streamdeck";

import { connectionManager } from "../obs/connection-manager";
import type { PreviewSettings } from "../obs/types";
import { StateAction, type ActionState } from "./state-action";

/** Canvas sizes: a key's image, and a dial's whole touchscreen segment. */
const KEY = { width: 144, height: 144 };
const DIAL = { width: 200, height: 100 };

/** Frames are requested no faster than this, whatever the setting says. */
const MIN_INTERVAL_MS = 250;

/** Marks a scene that is currently live, the way OBS's multiview does. */
const LIVE_COLOUR = "#e5484d";

/**
 * Letterboxes a screenshot onto the canvas, keeping its aspect ratio — Stream
 * Deck would otherwise stretch a 16:9 frame onto a square key.
 */
function frame(imageData: string, size: { width: number; height: number }, live: boolean): string {
	const { width, height } = size;
	const border = live
		? `<rect x="3" y="3" width="${width - 6}" height="${height - 6}" fill="none" stroke="${LIVE_COLOUR}" stroke-width="6"/>`
		: "";

	const svg =
		`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}">` +
		`<rect width="100%" height="100%" fill="#000"/>` +
		`<image width="${width}" height="${height}" preserveAspectRatio="xMidYMid meet" xlink:href="${imageData}"/>` +
		border +
		`</svg>`;

	return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

/**
 * Shows a live thumbnail of a source or scene on a key or a dial's
 * touchscreen, refreshed on a timer.
 *
 * Pointed at a scene, it outlines itself in red while that scene is live, and
 * pressing it switches to that scene; a row of these makes a small multiview.
 */
@action({ UUID: "dev.voidscape.obs-extensions.preview" })
export class ObsPreviewAction extends StateAction<PreviewSettings> {
	constructor() {
		super("imgs/actions/preview", ["CurrentProgramSceneChanged"]);
	}

	protected override async read(
		instanceId: string,
		settings: PreviewSettings,
		isDial: boolean,
	): Promise<ActionState | undefined> {
		const { sourceName, sourceUuid } = settings;
		if (!sourceName) {
			return undefined;
		}

		const size = isDial ? DIAL : KEY;
		const [{ imageData }, program] = await Promise.all([
			connectionManager.call(instanceId, "GetSourceScreenshot", {
				...(sourceUuid ? { sourceUuid } : { sourceName }),
				imageFormat: "jpg",
				imageWidth: size.width,
				imageCompressionQuality: 70,
			}),
			connectionManager.call(instanceId, "GetCurrentProgramScene"),
		]);

		const live = sourceUuid ? program.sceneUuid === sourceUuid : program.sceneName === sourceName;
		return { on: live, image: frame(imageData, size, live) };
	}

	/** Switches to the scene; on an input there is nothing to switch to, so it just refreshes. */
	protected override async press(instanceId: string, settings: PreviewSettings): Promise<void> {
		const { scenes } = await connectionManager.call(instanceId, "GetSceneList");
		const scene = scenes.find((candidate) =>
			settings.sourceUuid ? candidate.sceneUuid === settings.sourceUuid : candidate.sceneName === settings.sourceName,
		);

		if (scene) {
			await connectionManager.call(instanceId, "SetCurrentProgramScene", { sceneUuid: String(scene.sceneUuid) });
		}
	}

	protected override pollInterval(settings: PreviewSettings): number {
		return Math.max(MIN_INTERVAL_MS, (Number(settings.interval) || 1) * 1000);
	}
}
