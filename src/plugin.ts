import streamDeck from "@elgato/streamdeck";

import { pushConnectionUpdates } from "./actions/connections";
import { ObsAudioAction } from "./actions/obs-audio";
import { ObsFilterAction } from "./actions/obs-filter";
import { ObsFilterValueAction } from "./actions/obs-filter-value";
import { ObsOutputAction } from "./actions/obs-output";
import { ObsPreviewAction } from "./actions/obs-preview";
import { ObsSceneAction } from "./actions/obs-scene";
import { ObsTriggerAction } from "./actions/obs-trigger";
import { ObsVisibilityAction } from "./actions/obs-visibility";
import { connectionManager } from "./obs/connection-manager";

// OBS WebSocket passwords pass through this plugin, so keep the default level
// above trace: trace logs every message exchanged with the Stream Deck.
streamDeck.logger.setLevel("info");

streamDeck.actions.registerAction(new ObsTriggerAction());
streamDeck.actions.registerAction(new ObsFilterAction());
streamDeck.actions.registerAction(new ObsOutputAction());
streamDeck.actions.registerAction(new ObsSceneAction());
streamDeck.actions.registerAction(new ObsVisibilityAction());
streamDeck.actions.registerAction(new ObsAudioAction());
streamDeck.actions.registerAction(new ObsFilterValueAction());
streamDeck.actions.registerAction(new ObsPreviewAction());

pushConnectionUpdates();

streamDeck
	.connect()
	// Deferred until after connect() so that reading global settings, which is
	// a round trip to the Stream Deck, has a live connection to travel over.
	.then(() => connectionManager.initialize())
	.catch((err) => streamDeck.logger.error("Failed to start the OBS Extensions plugin.", err));
