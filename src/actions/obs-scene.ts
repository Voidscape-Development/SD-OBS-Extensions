import { action } from "@elgato/streamdeck";

import { connectionManager } from "../obs/connection-manager";
import type { DataSourceResult, SceneSettings } from "../obs/types";
import { sourceItems } from "./property-inspector";
import { StateAction, type ActionState } from "./state-action";

/** Targets a scene by UUID where one is known, falling back to its name. */
function sceneRef(settings: SceneSettings): { sceneUuid: string } | { sceneName: string } {
	return settings.sourceUuid ? { sceneUuid: settings.sourceUuid } : { sceneName: settings.sourceName ?? "" };
}

/**
 * Switches to a scene, and lights up while that scene is live.
 *
 * In studio mode it can target the preview instead of the program. On a dial,
 * turning steps through the scene list in the order OBS shows it, pressing
 * switches to the chosen scene, and the touchscreen names the current one.
 */
@action({ UUID: "dev.voidscape.obs-extensions.scene" })
export class ObsSceneAction extends StateAction<SceneSettings> {
	constructor() {
		super("imgs/actions/scene", ["CurrentProgramSceneChanged", "CurrentPreviewSceneChanged", "StudioModeStateChanged"]);
	}

	/** The scene currently in the action's target, or undefined outside studio mode for the preview. */
	async #current(
		instanceId: string,
		settings: SceneSettings,
	): Promise<{ sceneName: string; sceneUuid: string } | undefined> {
		if (settings.target !== "preview") {
			return connectionManager.call(instanceId, "GetCurrentProgramScene");
		}

		return connectionManager.call(instanceId, "GetCurrentPreviewScene").catch(() => undefined);
	}

	protected override async read(instanceId: string, settings: SceneSettings, isDial: boolean): Promise<ActionState> {
		const current = await this.#current(instanceId, settings);
		const on = Boolean(
			current &&
			(settings.sourceUuid ? current.sceneUuid === settings.sourceUuid : current.sceneName === settings.sourceName),
		);

		return { on, text: isDial ? (current?.sceneName ?? "Not in studio mode") : undefined };
	}

	protected override async press(instanceId: string, settings: SceneSettings): Promise<void> {
		if (!settings.sourceName) {
			throw new Error("This action has no scene selected.");
		}

		await this.#switchTo(instanceId, settings, sceneRef(settings));
	}

	/** Steps to the next scene down the list, or up it, wrapping at either end. */
	protected override async turn(instanceId: string, settings: SceneSettings, ticks: number): Promise<void> {
		const { scenes } = await connectionManager.call(instanceId, "GetSceneList");
		const ordered = [...scenes].sort((a, b) => Number(b.sceneIndex) - Number(a.sceneIndex));
		const current = await this.#current(instanceId, settings);

		const index = ordered.findIndex((scene) => scene.sceneUuid === current?.sceneUuid);
		const next = ordered[(((index + Math.sign(ticks)) % ordered.length) + ordered.length) % ordered.length];

		if (next) {
			await this.#switchTo(instanceId, settings, { sceneUuid: String(next.sceneUuid) });
		}
	}

	async #switchTo(
		instanceId: string,
		settings: SceneSettings,
		scene: { sceneUuid: string } | { sceneName: string },
	): Promise<void> {
		await connectionManager.call(
			instanceId,
			settings.target === "preview" ? "SetCurrentPreviewScene" : "SetCurrentProgramScene",
			scene,
		);
	}

	protected override async items(name: string, settings: SceneSettings): Promise<DataSourceResult | undefined> {
		return name === "sources" ? sourceItems(settings, "scenes") : undefined;
	}
}
