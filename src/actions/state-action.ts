import streamDeck, {
	SingletonAction,
	type DialAction,
	type DialDownEvent,
	type DialRotateEvent,
	type DidReceiveSettingsEvent,
	type KeyAction,
	type KeyDownEvent,
	type SendToPluginEvent,
	type TouchTapEvent,
	type WillAppearEvent,
	type WillDisappearEvent,
} from "@elgato/streamdeck";
import type { OBSEventTypes } from "obs-websocket-js";

import { connectionManager } from "../obs/connection-manager";
import type { DataSourceResult, SourceScopedSettings } from "../obs/types";
import { handleConnectionRequest, type ConnectionRequest } from "./connections";
import { RotationThrottle } from "./dial";
import { instanceItems, sourceItems, syncIdentities, syncOnRename } from "./property-inspector";

/** What an action shows, read from OBS. */
export type ActionState = {
	/** Picks the key's state, and the touchscreen's icon. */
	on: boolean;
	/** Key title and touchscreen value; left alone on a key when undefined. */
	text?: string;
	/** Replaces the key's image, and fills a dial's whole touchscreen. */
	image?: string;
	/** Anything further for the touchscreen, merged over the defaults. */
	feedback?: Record<string, unknown>;
};

type Target<S extends SourceScopedSettings> = KeyAction<S> | DialAction<S>;

/**
 * The shared shape of every action that shows something live from OBS.
 *
 * As with the OBS Filter action, what is displayed comes only from reading
 * OBS: on appearing, on reconnecting, whenever one of the events a subclass
 * names arrives, after its own press, and on a timer where a subclass asks
 * for one. Nothing is ever shown optimistically, so a press that fails, or a
 * change made inside OBS, lands on the action as the truth.
 *
 * Subclasses say how to read their state and what a press and a turn do; this
 * class owns rendering, the property inspector plumbing and error reporting.
 */
export abstract class StateAction<S extends SourceScopedSettings> extends SingletonAction<S> {
	readonly #rotation = new RotationThrottle();
	readonly #timers = new Map<string, NodeJS.Timeout>();

	/**
	 * @param image Folder holding the action's `key` and `key-active` artwork.
	 * @param events OBS events after which every action on that instance re-reads.
	 * @param throttleTurns Whether a turn is discrete and so rate limited, as
	 * the other actions do; continuous adjustments want every tick.
	 */
	protected constructor(
		private readonly image: string,
		events: (keyof OBSEventTypes)[],
		private readonly throttleTurns = true,
	) {
		super();

		for (const event of events) {
			connectionManager.onObs(event, (instanceId) => void this.renderAll(instanceId));
		}

		connectionManager.on("stateChanged", ({ instanceId }) => void this.renderAll(instanceId));
		syncOnRename(this);
	}

	/** Reads what the action should show; undefined leaves it as it is. */
	protected abstract read(instanceId: string, settings: S, isDial: boolean): Promise<ActionState | undefined>;

	/** A key press, dial press or touchscreen tap. */
	protected abstract press(instanceId: string, settings: S): Promise<void>;

	/** Turning the dial; does nothing unless a subclass says otherwise. */
	protected async turn(_instanceId: string, _settings: S, _ticks: number): Promise<void> {}

	/** How often to re-read regardless of events, in milliseconds; never by default. */
	protected pollInterval(_settings: S): number | undefined {
		return undefined;
	}

	/** Dropdown contents beyond the instance list; sources by default. */
	protected async items(name: string, settings: S): Promise<DataSourceResult | undefined> {
		return name === "sources" ? sourceItems(settings) : undefined;
	}

	/* --- Lifecycle -------------------------------------------------------- */

	override async onWillAppear(ev: WillAppearEvent<S>): Promise<void> {
		await this.#settle(ev.action, ev.payload.settings);
	}

	override async onDidReceiveSettings(ev: DidReceiveSettingsEvent<S>): Promise<void> {
		await this.#settle(ev.action, ev.payload.settings);
	}

	override onWillDisappear(ev: WillDisappearEvent<S>): void {
		clearInterval(this.#timers.get(ev.action.id));
		this.#timers.delete(ev.action.id);
		this.#rotation.forget(ev.action.id);
	}

	async #settle(target: Target<S>, settings: S): Promise<void> {
		clearInterval(this.#timers.get(target.id));

		const interval = this.pollInterval(settings);
		if (interval) {
			this.#timers.set(
				target.id,
				setInterval(() => void this.render(target, settings), interval),
			);
		}

		await syncIdentities(target, settings);
		await this.render(target, settings);
	}

	/* --- Input ------------------------------------------------------------ */

	override async onKeyDown(ev: KeyDownEvent<S>): Promise<void> {
		await this.#run(ev.action, ev.payload.settings, (id) => this.press(id, ev.payload.settings));
	}

	override async onDialDown(ev: DialDownEvent<S>): Promise<void> {
		await this.#run(ev.action, ev.payload.settings, (id) => this.press(id, ev.payload.settings));
	}

	/** The touchscreen sits above its dial, so a tap is a press. */
	override async onTouchTap(ev: TouchTapEvent<S>): Promise<void> {
		await this.#run(ev.action, ev.payload.settings, (id) => this.press(id, ev.payload.settings));
	}

	override async onDialRotate(ev: DialRotateEvent<S>): Promise<void> {
		const { ticks, settings } = ev.payload;
		if (ticks === 0 || (this.throttleTurns && !this.#rotation.allows(ev.action.id))) {
			return;
		}

		await this.#run(ev.action, settings, (id) => this.turn(id, settings, ticks));
	}

	async #run(target: Target<S>, settings: S, work: (instanceId: string) => Promise<void>): Promise<void> {
		try {
			const { instanceId } = settings;
			if (!instanceId || !connectionManager.isConnected(instanceId)) {
				throw new Error("Not connected to the selected OBS instance.");
			}

			await work(instanceId);
			await this.render(target, settings);
		} catch (err) {
			streamDeck.logger.error(`${this.manifestId}: ${err instanceof Error ? err.message : String(err)}`);
			await target.showAlert();
		}
	}

	/* --- Rendering -------------------------------------------------------- */

	/** Re-reads every action pointed at an instance, or every action at all. */
	protected async renderAll(instanceId?: string): Promise<void> {
		for (const current of this.actions) {
			const settings = await current.getSettings();
			if (!instanceId || settings.instanceId === instanceId) {
				await this.render(current, settings);
			}
		}
	}

	protected async render(target: Target<S>, settings: S): Promise<void> {
		const { instanceId } = settings;
		if (!instanceId || !connectionManager.isConnected(instanceId)) {
			return;
		}

		let state: ActionState | undefined;
		try {
			state = await this.read(instanceId, settings, target.isDial());
		} catch {
			// The target may have gone, or the connection dropped mid-read;
			// leave the last state known to be real rather than guess.
		}

		if (!state) {
			return;
		}

		if (target.isKey()) {
			await target.setState(state.on ? 1 : 0);
			if (state.text !== undefined) {
				// An empty title hands the key back to the title the user set.
				await target.setTitle(state.text || undefined);
			}
			if (state.image) {
				await target.setImage(state.image);
			}
			return;
		}

		await target.setFeedback({
			...(state.image
				? { "full-canvas": state.image }
				: {
						icon: `${this.image}/key${state.on ? "-active" : ""}@2x.png`,
						value: state.text || (state.on ? "On" : "Off"),
					}),
			...state.feedback,
		});
	}

	/* --- Property inspector ------------------------------------------------ */

	override async onSendToPlugin(ev: SendToPluginEvent<ConnectionRequest, S>): Promise<void> {
		if (await handleConnectionRequest(ev.payload)) {
			return;
		}

		const { event } = ev.payload;
		const settings = await ev.action.getSettings();

		if (event === "capabilities") {
			await streamDeck.ui.sendToPropertyInspector({
				event,
				controller: ev.action.isDial() ? "Encoder" : "Keypad",
				connected: Boolean(settings.instanceId) && connectionManager.isConnected(settings.instanceId!),
			});
			return;
		}

		const items = event === "instances" ? instanceItems() : await this.items(event, settings);
		if (items) {
			await streamDeck.ui.sendToPropertyInspector({ event, items });
		}
	}
}
