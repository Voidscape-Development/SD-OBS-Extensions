/**
 * Shared behaviour for the property inspectors of the live-state actions,
 * which are all an instance plus a few dropdowns read from OBS. Markup opts in
 * declaratively:
 *
 * - `#instance` is the instance dropdown; changing it reloads every other
 *   dropdown, as does its connection coming up or going down.
 * - `data-after="<id>"` on a dropdown reloads it when that control changes,
 *   since what it lists depends on the selection there.
 * - `data-controller="Keypad"` or `"Encoder"` shows an element only on keys or
 *   only on dials.
 * - `#hint` explains the action while connected, from its `data-connected`.
 */
(() => {
	const client = SDPIComponents.streamDeckClient;
	const el = (id) => document.getElementById(id);

	/**
	 * The plugin reads the action's saved settings to fill a dependent
	 * dropdown, and the parent's save is a round trip to the Stream Deck, so
	 * the child waits a moment rather than loading against the old value.
	 */
	const SETTLE_MS = 300;

	const dropdowns = () => [...document.querySelectorAll("sdpi-select[datasource]:not(#instance)")];

	const refresh = (elements) => setTimeout(() => elements.forEach((element) => element.refresh?.()), SETTLE_MS);

	let wasConnected;

	async function update() {
		const { payload } = await client.get(
			"sendToPlugin",
			"sendToPropertyInspector",
			(msg) => msg.payload?.event === "capabilities",
			{ event: "capabilities" },
		);

		for (const element of document.querySelectorAll("[data-controller]")) {
			element.style.display = element.dataset.controller === payload.controller ? "" : "none";
		}

		const hint = el("hint");
		hint.classList.toggle("warn", !payload.connected);
		hint.textContent = payload.connected
			? (hint.dataset.connected ?? "")
			: "Not connected. Connect this instance from the Connections tab to load what it can control.";

		if (wasConnected !== undefined && wasConnected !== payload.connected) {
			refresh(dropdowns());
		}
		wasConnected = payload.connected;
	}

	el("instance").addEventListener("valuechange", () => {
		refresh(dropdowns());
		update().catch(() => undefined);
	});

	for (const element of document.querySelectorAll("[data-after]")) {
		el(element.dataset.after).addEventListener("valuechange", () => refresh([element]));
	}

	document.addEventListener("obsx:connections", () => update().catch(() => undefined));
	update().catch(() => undefined);
})();
