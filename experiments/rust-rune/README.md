# Milagre on Rune (experiment)

Milagre's desktop UI on [Rune](https://github.com/anomalyco/rune), a Rust UI toolkit with its own Metal renderer,
text stack and component kit. It is the second native experiment after `../rust-gpui`. Its target is main's desktop
app as it ships (`apps/desktop/app`): cards floating on the dotted `page` under a 44-point window strip, the sidebar card
on the left, the transparent Chat area, the Details glass overlay and the panel cards on the right. The GPUI crate is
reference only, for logic and structure. macOS only. It runs on `data::FixtureSource`, or Milagre's daemon with
`--features live`.

- `COMPONENT-FIT.md`: what Rune gives for each thing Milagre draws, and the webview plan.
- `CONVENTIONS.md`: layout, rules for parallel agents, and the wave plan for the rest of the port.
- `../rust-gpui/PORT-MAP.md`: the surfaces, the host boundary and the work packages both experiments share.

## Run

```sh
cd experiments/rust-rune
export CARGO_TARGET_DIR=target/agent-<name>
cargo run                                   # the 1240x820 window, following the system appearance
cargo test
cargo clippy --all-targets -- -D warnings
cargo fmt --check
```

In the window, ⌘B collapses the sidebar to its rail and ⌘⇧T switches between light and dark. The red button hides
the window (the Dock icon brings it back) and ⌘Q asks before quitting, as the desktop app does.

## Snapshots

Debug builds take Rune's headless flags; a release build needs `--features tooling`. Nothing opens a window. The app draws with font smoothing off, as main's `-webkit-font-smoothing: antialiased` does, so snapshots pass `--font-smoothing off` to match:

```sh
cargo run -- --list-scenes
cargo run -- --snap /tmp/rune-shell-dark.png  --scene shell --theme dark  --size 1240x820 --scale 2 --font-smoothing off
cargo run -- --snap /tmp/rune-shell-light.png --scene shell --theme light --size 1240x820 --scale 2 --font-smoothing off
```

| Scene               | State                                                          |
| ------------------- | -------------------------------------------------------------- |
| `shell`             | The fixture's first Chat open, no panels                       |
| `light`, `dark`     | The same with the colour mode set instead of following the theme flag |
| `sidebar-collapsed` | The rail instead of the sidebar                                |
| `panel-closed`      | Details and every panel card closed                            |
| `focus`             | Both closed                                                    |
| `appearance-large`  | Chat text 16, sidebar text +2, Chat width 904                  |
| `details`           | The Details glass overlay                                      |
| `details-folded`    | Details with a section folded                                  |
| `panel-changes`     | The Changes panel card (also `panel-browser`, `panel-artifact`) |
| `panel-browser-tabs` | The Browser panel with two tabs, an address and the page       |
| `panel-browser-servers` | A new tab's start page: this Chat's servers and other browsers |
| `panel-browser-error` | A page that failed to load, with Try again                     |
| `panel-browser-expanded` | The Browser card maximized over the Chat                     |
| `panel-browser-comments`, `panel-browser-comment-options` | The toolbar with Comment armed and Send with its count, and the Comment toggle's menu |
| `terminal`          | The Terminals drawer under the Chat                            |
| `sidebar-new-menu`  | The sidebar footer's + menu: New Chat and Add Project…         |
| `sidebar-long-lines` | Rows whose second lines hold more than the sidebar is wide: a fact that doesn't fit drops whole |
| `sidebar-layout-menu` | The menu a right-click on the sidebar opens: Chat list layout and Chat order |
| `sidebar-snoozed`   | Two Snoozed Chats in the Snoozed section above Done            |
| `composer-provider-setup`, `composer-provider-setup-terminal`, `composer-provider-setup-new-chat` | The sign-in card above the composer: Set up account, a terminal sign-in, and Install on a New Chat |
| `composer-drop`     | Files hovering the Chat: the dashed "Drop to attach" target     |
| `composer-compact`  | Appearance › Composer set to Compact: the empty prompt on one row |
| `updates-popover`, `updates-installing` | The footer's Updates popover, and while a computer's CLI installs |
| `sidebar-rail-card` | The rail's hover card of a Chat, with its Sub-Chats listed     |
| `sidebar-free-drag` | Free order, a Chat held over a place: the rows slide aside     |
| `sim-list`, `sim-attaching` | The Simulators pill's popover: this Chat's devices, then Attach simulator with a cabled iPhone and Simlock's pool |
| `sim-docked`        | A fake iPhone docked beside the Chat, live (also `sim-view-only`, `sim-landscape` on an Android emulator) |
| `sim-typing`        | More's extras and Type and paste open                          |
| `sim-connecting`, `sim-error` | A device that sends no frame, and one whose video won't start |
| `sim-focus`         | The viewer filling the window                                  |
| `sim-comments`, `sim-comment-pins` | Simulator comments: a drawn area and a tap, with a bubble open or both pins showing |
| `sim-picker`        | The device menu under the header's name                        |
| `sim-duo`           | A foldable's pose buttons and hinge slider                     |
| `canvas`            | The canvas: sections, Worktree cards with Chat rows, Links and the zoom bar |
| `canvas-selected`, `canvas-chat-mode` | A Link selected with Remove Link, and the Chat mode dialog |
| `canvas-needs-you`, `canvas-zoomed` | The Needs you filter, and the graph at 150% |
| `link`, `link-changes` | A Link workspace on its Chat, then with each member's Changes |
| `link-canvas`       | The canvas opened from a Link, showing only its Projects       |

## Bundle

```sh
scripts/bundle-macos.sh                     # /tmp/milagre-rune-bundle/Milagre Rune.app from HEAD
scripts/bundle-macos.sh --install           # into ~/Applications, relaunching a running copy
scripts/live-macos.sh                       # rebuild and reopen on every new commit
```

The bundle is `com.milagre.rune-poc` with a violet icon (`scripts/make-icon.sh`) and claims `milagre-rune://`, never
`milagre://`, so it can't take Milagre's links. `MILAGRE_BACKGROUND=1` starts it with no Dock icon, window in front,
notifications or panels. Its own files (the window frame) go in `~/Library/Application Support/Milagre Rune`, or
`MILAGRE_RUNE_STATE_DIR`.

## Browser panel (Chromium)

Browser panel pages are embedded Chromium, behind the `cef` feature. Default `cargo build`, `cargo test` and the
`--snap` scenes don't download it: they keep `webview::Recorder` and the panel's stand-in.

```sh
scripts/cef-macos.sh run                    # cargo build --features cef, a dev bundle, then the app
MILAGRE_RUNE_SOURCE=fixture MILAGRE_RUNE_STATE_DIR=$(mktemp -d) scripts/cef-macos.sh run
scripts/bundle-macos.sh                     # release bundle, Chromium included
```

The first `--features cef` build downloads the CEF minimal distribution (about 350 MB unpacked) into `CEF_PATH`
(default `~/.cache/milagre-rune-cef`) and builds its C++ wrapper with CMake and Ninja. `cef-macos.sh` sets that
default, so export `CEF_PATH` in your shell too: `cargo clippy --features cef` without it downloads another copy into
the target folder, and switching between the two rebuilds `cef-dll-sys` and everything above it (about 15 s in debug).

**Binding.** The `cef` crate (tauri-apps/cef-rs), pinned to `=158.0.0` (CEF 158.0.6, Chromium 158). It is the
maintained Rust binding: generated from CEF's C API, released per CEF version, with macOS arm64 builds and the whole
API including DevTools messages and request contexts. `cef-rs` only wraps the C API, so the host's code reads as
CEF's own docs. Pages are windowed child NSViews on the window's content view (Alloy style), as the wry pages were and
as Electron's `<webview>` is; off-screen rendering would need an external texture in Rune's Metal pass, which Rune
doesn't have. The sandbox is off (`default-features = false`), so the bundle needs no sandbox library or
entitlements.

**Processes.** Chromium starts helpers from the bundle. `app::run` first calls `webview::run_helper_if_asked`, which
runs `cef::execute_process` and exits when argv has `--type=`, so the main binary could serve as its own helper. The
bundle uses a separate `milagre-rune-cef-helper` binary in each helper app, so the main binary's Info.plist and Dock
icon never start for a helper. CEF runs on an external message pump: `on_schedule_message_pump_work` queues
`do_message_loop_work` on the main dispatch queue, which Rune's AppKit loop drains, and winit's NSApplication gains
the `CrAppControlProtocol` methods Chromium asks for. CEF starts on the first page and stops in `App::on_quit`.

```
Milagre Rune.app/Contents/
  MacOS/milagre-rune
  Frameworks/Chromium Embedded Framework.framework
  Frameworks/milagre-rune Helper.app            (+ " (GPU)", " (Renderer)", " (Plugin)", " (Alerts)")
             └ Contents/MacOS/milagre-rune Helper …   the milagre-rune-cef-helper binary
  Resources/chromium-credits.html, cef-LICENSE.txt
```

`scripts/cef-macos.sh assemble APP HELPER` writes the Frameworks part into any bundle; `run` keeps
`$CARGO_TARGET_DIR/debug/cef-dev/Milagre Rune.app` (`com.milagre.rune-poc.dev`), `bundle-macos.sh` makes the release one.
`run` copies and ad-hoc signs only the parts newer than the bundle's: macOS checks every new or re-signed executable
on its first launch, about 6 ms per MB of a 250 MB debug binary on an idle Mac, and far longer on a busy one. It
starts the app as a child rather than `exec`, because Rune times "setup in `main` before `run`" from the process's
start, which an `exec` would date back to the script's, build included.
A build without the framework in its bundle (plain `cargo run --features cef`) prints why and keeps the stand-in.

**Sessions.** One request context per computer, in `<state>/Browser/<computer>.<generation>` (Chromium opens only
a profile directly in its root cache path); another computer's pages go through its SOCKS5 proxy (the context's
`proxy` preference). Settings › Browser › Sign out deletes that context's cookies, HTTP cache and auth, then moves it
to a fresh generation folder (Chromium keeps an open profile's files locked), reopening its pages signed out; older
generations are deleted at the next launch. Saved passwords use a mock Keychain unless `MILAGRE_RUNE_KEYCHAIN=1`
(then "Milagre Rune Safe Storage"), so a dev run never prompts for or reads another app's Keychain items.

**DevTools.** Chromium's own remote-debugging port stays closed, as Electron's is in main. Instead
`webview::cdp` is main's `cdp-proxy` over CEF's DevTools message API: a loopback HTTP and WebSocket server on a random
port behind a random `/<48 hex>` prefix, answering `/json/version`, `/json/list`, `/devtools/page/<32 HEX id>` and
`PUT /files/<name>`, with the same Host check, Origin refusal and refused domains (`Target`, `Browser`, `Storage`,
`SystemInfo`, `Tethering`, cookies, flattened sessions). Every Chat page is listed under its Chat, and the
publication main sends the daemon as `browser:panel-pages` (`{port, prefix, pages: [{id, chatId, title, url}]}`) is
written to `<state>/browser-panel-pages.json` (mode 0600):

```sh
d=$MILAGRE_RUNE_STATE_DIR; base="http://127.0.0.1:$(jq .port $d/browser-panel-pages.json)$(jq -r .prefix $d/browser-panel-pages.json)"
curl "$base/json/version"
```

## Compared with main

Rendered at main's default window, 1240x820 @2x, against main's dev app in the same state. The frame matches: the
44-point strip with the bar at x 92 (toggle, Routines, Command palette on a 40-point pitch) and the title at the Chat
area's inset, the sidebar card at 12,44 with a 14-point radius and `--shadow-card`, the Chat area from 248 to the right
gutter with `.chat-column`'s inset and the 704-point Appearance width, the composer 18 above the window's foot, the
corner buttons from the right edge in main's order, Details 300 wide flush with the Chat area, and the panel cards a
gutter apart. Colours, shadows and the dot grid come from the same tables in both schemes (`theme::tests`).

What still differs is listed in each package's report; the frame's own gaps are the menu bar (Rune's File, View and Go
menus where main keeps Electron's default), the quit prompt also showing for the menu's and the Dock's Quit, and the
surfaces with no Rune package yet (Pull requests, Filters, the Terminals and panel contents).

Selection is one notch ahead of a plain port: a drag from one message into the next selects across them, as the web
app does (`El::selection_group`, `workspace::tests::a_drag_selects_across_messages`).
