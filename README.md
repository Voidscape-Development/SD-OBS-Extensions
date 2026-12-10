# OBS Extensions

A Stream Deck plugin for driving OBS Studio over obs-websocket, with an
optional companion OBS plugin that makes hotkey control exact rather than
approximate.

Two pieces live in this repository:

| Path | What it is |
| --- | --- |
| `src/`, `dev.voidscape.obs-extensions.sdPlugin/` | The Stream Deck plugin (TypeScript). |
| `obs-plugin/` | The optional companion OBS Studio plugin (C). |

The Stream Deck plugin works on its own. The companion is a strict upgrade —
see [Why the companion exists](#why-the-companion-exists). Its Windows and
macOS packages also bundle the Stream Deck plugin, and offer to install it when
Stream Deck is present without it — see
[`obs-plugin/README.md`](obs-plugin/README.md#installing-the-stream-deck-plugin).

## Actions

### Connections tab

Every action's property inspector has two tabs: **Settings**, for the action
itself, and **Connections**, which manages the plugin's OBS instances. Stream
Deck has no plugin-level settings screen, so connections are handled from
whichever action is open; there is no separate action to place for them.

The tab lists every connection with its live status — connected, connecting,
offline, or the error that stopped it — along with the OBS and obs-websocket
versions and whether the companion plugin was found. From there a connection
can be added, edited, connected or disconnected, or removed (which asks for a
second press, since every action pointing at it stops working). Status is
pushed while the inspector is open, so the list and the action's own dropdowns
follow along without a refresh. With no connections yet, the inspector opens
on this tab.

Connections are held open with automatic reconnection and exponential backoff,
so pressing a trigger key fires immediately rather than paying for a handshake.

### OBS Trigger

A single-state, fire-and-forget key. Three things it can do against a chosen
instance:

- **Global hotkey** — OBS's frontend hotkeys (start/stop streaming, recording,
  replay buffer, virtual camera, studio mode, screenshots, and so on).
- **Source hotkey** — hotkeys belonging to a specific source, picked from an
  alphabetical source list: mute/unmute and push-to-talk on audio sources,
  play/pause/restart on media and VLC sources, refresh on browser sources.
- **Filter** — enable or disable a filter on any source or scene.

Firing a hotkey tells the plugin nothing about what happened inside OBS, so the
key has nothing to report back: it shows one look, styled once, and flashes the
standard OK or alert on the press itself. Toggling, and seeing state, is the
OBS Filter action's job.

On a Stream Deck + dial the same three choices are offered three times over —
once for turning left, once for turning right, once for pressing — and each is
independent. One interaction can fire a global hotkey while another enables a
filter on an unrelated source, and any of them can be left set to *Nothing*.
Tapping the touchscreen does whatever pressing does; it sits directly above its
own dial, so splitting the two would only produce a second setting that has to
agree with the first. The touchscreen shows the last thing sent to OBS, which
remains the most a trigger ever knows.

### OBS Filter

Toggles one filter on a source or scene, and shows whether that filter is
currently on.

This is the one thing the plugin can genuinely track, so it is the one action
with two states. They are driven only by what OBS reports — through
`SourceFilterEnableStateChanged` events, and by re-reading the filter whenever
the key appears or the connection comes back — never by the press itself.
Stream Deck's own automatic state switching is turned off for this action, so a
filter flipped from inside OBS, from a second key, or by another client lands
on the key correctly, and a press that fails leaves the key showing the truth.

On a dial, turning left, turning right and pressing each get their own source,
filter and operation — enable, disable, toggle, or nothing. The defaults read
the way a dial looks: turning down disables, turning up enables, pressing
toggles. Since the three may point at different filters, the touchscreen can
only follow one of them, so which one is itself a setting; it defaults to the
press, and falls through to an interaction that has a filter when the nominated
one does not. What it shows is live state, on exactly the terms the key's two
states are.

A spin arrives as a burst of rotation events, and everything either action can
be pointed at is discrete — a hotkey, or a filter going on or off. A turn
therefore fires at most five times a second, rather than sending a flick's worth
of *Start recording* at OBS. Turning a detent at a time is well inside that.

### Live-state actions

These six follow the OBS Filter model: what a key or touchscreen shows is read
from OBS and kept current by its events, never assumed from a press.

| Action | Key | Dial |
| --- | --- | --- |
| **OBS Output** | Starts or stops streaming, recording, the replay buffer or the virtual camera; lit while running. Streaming and recording show their running time as the title, unless hidden. | Press starts or stops; the touchscreen shows the state and time. |
| **OBS Scene** | Switches to a scene, in program or (in studio mode) preview; lit while that scene is current. | Turning steps through the scene list in OBS's order; pressing switches to the chosen scene; the touchscreen names the current one. |
| **OBS Source Visibility** | Shows or hides a source in a scene; lit while visible. Targets the scene item id, so renaming the source changes nothing. | Left hides, right shows, press toggles. |
| **OBS Audio** | Mutes and unmutes an input; lit while live. | Turning sets the volume (step in dB is a setting); pressing mutes; the touchscreen draws the volume and a live level meter. |
| **OBS Filter Value** | — | Turns one numeric setting of a filter up and down, such as a gain filter's level, with an optional step and bounds. Pressing resets it to the filter's default. Follows changes made in OBS. |
| **OBS Preview** | A live thumbnail of a source or scene, refreshed on a set interval. A scene is outlined in red while live, and pressing switches to it. | The same, across the whole touchscreen segment. |

The audio meter needs obs-websocket's high-volume `InputVolumeMeters` event,
which arrives twenty times a second, so the plugin only subscribes to it on an
instance while an OBS Audio dial is on screen.

### Renames

Every action stores the UUID of the source it points at next to its name. A
name that still exists in OBS wins, since it is what was last picked; a name
that has gone is looked up by UUID and the new name written back, on
appearing and whenever OBS reports a rename. Filters work the same way with the
companion plugin, which is the only way to learn a filter's UUID.

## Why the companion exists

obs-websocket's `GetHotkeyList` returns a flat list of bare internal hotkey
names — no descriptions, no owning context, no de-duplication. Every audio
source contributes an identical `libobs.mute` entry and nothing says which
source it belongs to, so "pick a source, then pick its hotkey" cannot be built
from the API alone.

The plugin therefore has two hotkey backends, chosen automatically per
connection:

| | Without companion | With companion |
| --- | --- | --- |
| Hotkey labels | Curated catalog of known names, validated against `GetHotkeyList` | OBS's own localized descriptions, for every hotkey including third-party ones |
| Source hotkeys | Inferred from input kind, plus a runtime audio probe | Reported exactly by the source that registered them |
| Duplicate names | `OBSBasic.SelectScene` and friends are ambiguous — first match wins | Every hotkey individually addressable |
| Source renames | Break the button (targeting is by name) | Survive (targeting is by UUID) |
| Filter renames | Break the button | Survive (targeting is by UUID) |
| Requires | OBS Studio 33+ | OBS Studio 33+ |

Nothing is unreachable in either mode: anything the curated catalog does not
cover is still listed under "All hotkeys".

The companion talks over the *same* obs-websocket connection using vendor
requests — no second socket, no extra port, no separate authentication. See
[`obs-plugin/README.md`](obs-plugin/README.md) for the protocol and build
instructions.

## Requirements

- Stream Deck 7.1 or later, and a Stream Deck + for the dial layouts of the
  OBS Trigger and OBS Filter actions.
- OBS Studio 28 or later, with the WebSocket server enabled
  (*Tools → WebSocket Server Settings*).
- OBS Studio 33 or newer.

## Building the Stream Deck plugin

```sh
npm install
npm run build        # bundle to dev.voidscape.obs-extensions.sdPlugin/bin
npm run watch        # rebuild and restart the plugin on change
npm run check        # type check
npm run format       # prettier over src/ and the property inspectors
```

## Continuous integration

Both halves build in CI, and each only runs when its own files change — a
TypeScript-only commit does not spend time on the three-platform OBS matrix.
Tags and pushes to `main` build everything, since a release and the nightly
pre-release need the full set of artifacts.

| Workflow | Runs on | What it does |
| --- | --- | --- |
| `pull-request.yaml` | Pull requests | Formatting checks, then whichever halves changed. |
| `push.yaml` | `main`, `release/**`, tags | The same, plus a draft release on a version tag and the nightly pre-release on `main`. |
| `dispatch.yaml` | Manual | Build either half on demand. |

### Getting a development build

Every push to `main` replaces the **`nightly`** pre-release on the
[Releases page](../../releases/tag/nightly) with fresh builds of both halves —
the `.streamDeckPlugin` and the OBS companion packages — so no GitHub account
is needed to download them. These builds are untested; use a tagged release
for anything that matters.

For other branches and pull requests, every run of the Stream Deck job uploads two artifacts:

- **`…-streamdeck-<commit>`** — a `.streamDeckPlugin` file. Download it, unzip,
  and double-click to install; Stream Deck handles the rest.
- **`…-streamdeck-unpacked-<commit>`** — the plugin directory as-is, for
  dropping straight into the Stream Deck plugins folder when a packaged install
  misbehaves.

The OBS companion job uploads per-platform packages (Windows installer and
zip, macOS pkg, Ubuntu deb) plus debug symbols, using the standard
[obs-plugintemplate](https://github.com/obsproject/obs-plugintemplate) build
scripts.

### Layout notes

The companion plugin is a subdirectory rather than its own repository, so the
plugintemplate tooling is split to suit: the build scripts live in
`obs-plugin/.github/scripts/` (they resolve the project root as two directories
above themselves, which makes `obs-plugin/` the root), while the composite
actions stay in the repository's own `.github/actions/` and are pointed at the
subdirectory through their `workingDirectory` input.

`obs-plugin/cmake/`, `obs-plugin/.github/scripts/` and `build-aux/` are copied
verbatim from the template and should stay that way so upstream updates apply
cleanly. Only three files diverge, each with a comment saying why.

## Notes

Stream Deck stores plugin global settings as plain JSON on disk, so OBS
WebSocket passwords are held unencrypted. This matches how other OBS-oriented
Stream Deck plugins behave, but it is worth knowing before pointing this at a
remote OBS instance.

Some things are better done with a dedicated request than with a hotkey, and
this plugin deliberately does not route them through one: scene switching
(`SetCurrentProgramScene`) and scene item visibility (`SetSceneItemEnabled`)
are both unambiguous over obs-websocket, whereas their hotkey equivalents are
registered once per scene under a shared name.

## License

GPL-2.0, in full in [`LICENSE`](LICENSE).

The companion plugin links against libobs and vendors `obs-websocket-api.h`,
both of which are GPL-2.0-or-later, so the whole repository is licensed to
match.
