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

Debug builds take Rune's headless flags; a release build needs `--features tooling`. Nothing opens a window:

```sh
cargo run -- --list-scenes
cargo run -- --snap /tmp/rune-shell-dark.png  --scene shell --theme dark  --size 1240x820 --scale 2
cargo run -- --snap /tmp/rune-shell-light.png --scene shell --theme light --size 1240x820 --scale 2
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
| `terminal`          | The Terminals drawer under the Chat                            |
| `sidebar-search`    | The sidebar's Search filtering the rows                        |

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

## Compared with main

Rendered at main's default window, 1240x820 @2x, against main's dev app in the same state. The frame matches: the
44-point strip with the bar at x 92 (toggle, Routines, Command palette on a 40-point pitch) and the title at the Chat
area's inset, the sidebar card at 12,44 with a 14-point radius and `--shadow-card`, the Chat area from 248 to the right
gutter with `.chat-column`'s inset and the 704-point Appearance width, the composer 18 above the window's foot, the
corner buttons from the right edge in main's order, Details 300 wide flush with the Chat area, and the panel cards a
gutter apart. Colours, shadows and the dot grid come from the same tables in both schemes (`theme::tests`).

What still differs is listed in each package's report; the frame's own gaps are the menu bar (Rune's File, View and Go
menus where main keeps Electron's default), the quit prompt also showing for the menu's and the Dock's Quit, and the
surfaces with no Rune package yet (Routines, Canvas, Pull requests, Filters, the Terminals and panel contents).

Selection is one notch ahead of a plain port: a drag from one message into the next selects across them, as the web
app does (`El::selection_group`, `workspace::tests::a_drag_selects_across_messages`).
