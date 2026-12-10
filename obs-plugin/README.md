# OBS Extensions — companion plugin

An optional native OBS Studio plugin that makes the Stream Deck plugin's hotkey
support exact instead of approximate. On Windows and macOS it can also install
the Stream Deck plugin; see [Installing the Stream Deck plugin](#installing-the-stream-deck-plugin).

## Why it exists

obs-websocket's `GetHotkeyList` returns a flat array of bare internal hotkey
names — no descriptions, no owning context, and no de-duplication. In practice
that means:

- Every audio source contributes an identical `libobs.mute` entry, and nothing
  in the response says which source each belongs to.
- Names are internal identifiers (`libobs.push-to-mute`, `OBSBasic.SelectScene`)
  rather than the localized labels OBS shows in its own hotkey settings.
- `TriggerHotkeyByName` disambiguates only by *name*, so a renamed source breaks
  the target, and frontend-registered duplicates (one `OBSBasic.SelectScene` per
  scene) cannot be told apart at all.

Running in-process, this plugin can call `obs_enum_hotkeys()` and read each
hotkey's localized description, its stable identity, and the source, output,
encoder, or service that registered it — including that source's UUID.

Without it, the Stream Deck plugin still works; it falls back to a curated
catalog of well-known hotkey names filtered against `GetHotkeyList`. With it,
the hotkey dropdowns show real labels, every entry is individually addressable,
and buttons survive source renames.

## How it connects

There is no second socket and no extra port. The plugin registers an
[obs-websocket vendor](https://github.com/obsproject/obs-websocket/blob/master/lib/obs-websocket-api.h)
named `dev.voidscape.obs-extensions`, and the Stream Deck plugin reaches it with
ordinary `CallVendorRequest` calls over the connection it already holds — same
authentication, same port. If the plugin is not installed, that request fails
and the Stream Deck plugin quietly falls back.

The wire contract is documented in [`src/vendor-protocol.h`](src/vendor-protocol.h),
mirrored on the TypeScript side in `src/obs/vendor-protocol.ts`.

| Request | Purpose |
| --- | --- |
| `GetVersion` | Capability probe; returns the protocol version. |
| `GetHotkeys` | Full hotkey inventory with descriptions and resolved context. |
| `TriggerHotkey` | Resolves a stable composite key to a live hotkey and fires it. |
| `GetFilter` | Resolves a filter by name or UUID to its current name and UUID, so renamed filters are followed. |

### A note on hotkey IDs

`obs_hotkey_id` is handed out by an incrementing counter at registration time.
It is not persisted and is not stable across OBS restarts, or across a source
being removed and re-added. `GetHotkeys` reports the id for the current session,
but clients must never store it. Instead store the composite of
`name` + `registererType` + `contextUuid` + `description` and let
`TriggerHotkey` resolve it to a live id on each press.

`TriggerHotkey` resolves in two passes: the first honours `contextUuid`, and if
nothing matches it retries against `contextName`, so a source that was deleted
and re-created under the same name keeps working.

## Installing the Stream Deck plugin

The macOS and Windows packages built by CI bundle the packaged Stream Deck
plugin in the module's `data/` directory. When OBS finishes loading and Stream
Deck is installed without the plugin, the companion offers to install it;
accepting opens the bundled `.streamDeckPlugin`, which Stream Deck installs.
Declining is remembered in the OBS user config (`[OBSExtensions]
DeclinedStreamDeckInstall`), and **Tools → Install OBS Extensions Stream Deck
Plugin** stays available, which also updates an existing install.

Local builds have no bundled plugin, so neither appears. To try it, pack the
Stream Deck plugin into `data/` before configuring:

```sh
# From the repository root
npm ci && npm run build
npx streamdeck pack ./dev.voidscape.obs-extensions.sdPlugin --output obs-plugin/data --force --no-file-list
```

Linux has no Stream Deck app, so the installer is not built there.

## Requirements

- OBS Studio 33 or later.
- obs-websocket 5.x, bundled with OBS since 28.0.
- The OBS development headers, via a full OBS source build or the OBS SDK.

## Building

This directory is a self-contained
[obs-plugintemplate](https://github.com/obsproject/obs-plugintemplate) project.
`buildspec.json` pins the OBS version and prebuilt dependencies, which the
build scripts download for you:

```sh
# From this directory. Presets: macos, ubuntu-x86_64, windows-x64
cmake --preset ubuntu-x86_64
cmake --build --preset ubuntu-x86_64
```

CI uses the same scripts the template ships:

```sh
.github/scripts/build-ubuntu --config Release
.github/scripts/build-macos --config Release
.github/scripts/Build-Windows.ps1 -Configuration Release
```

Those scripts resolve the project root as two directories above themselves,
which is why they live here rather than at the repository root — it makes this
directory the project root without any patching.

Prebuilt packages for all three platforms are attached to every CI run; see the
repository README.

## Installing

`cmake --install build` covers a system-wide install. During development the
per-user plugin directories are usually easier — copy the built module and the
`data/` directory to:

| Platform | Path |
| --- | --- |
| Windows | `C:\ProgramData\obs-studio\plugins\obs-extensions\` (data in `...\obs-extensions\data\`) |
| macOS | `~/Library/Application Support/obs-studio/plugins/obs-extensions.plugin` |
| Linux | Use `cmake --install build --prefix /usr`, which installs under `<libdir>/obs-modules/plugins` |

Restart OBS afterwards. The OBS log should contain:

```
[obs-extensions] Registered obs-websocket vendor 'dev.voidscape.obs-extensions' (protocol version 1).
```

If you instead see a warning about obs-websocket not being available, the
WebSocket server plugin is missing or disabled.

## Third-party code

`vendor/obs-websocket-api.h` is copied verbatim from
[obs-websocket](https://github.com/obsproject/obs-websocket) (GPL-2.0-or-later).
It is header-only and reaches obs-websocket through the OBS proc handler, so
there is no build-time or link-time dependency on obs-websocket itself.
