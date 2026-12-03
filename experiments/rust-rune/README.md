# Milagre on Rune (experiment)

Milagre's desktop UI on [Rune](https://github.com/anomalyco/rune), a Rust UI toolkit with its own Metal renderer,
text stack and component kit. It is the second native experiment after `../rust-gpui` and ports the same design
(design A: an integrated sidebar and top row on `canvas`, the Chat card on `page`, the side panel on `canvas`). macOS
only. It runs on `data::FixtureSource`; it never talks to a daemon.

- `COMPONENT-FIT.md`: what Rune gives for each thing Milagre draws, and the webview plan.
- `CONVENTIONS.md`: layout, rules for parallel agents, and the wave plan for the rest of the port.
- `../rust-gpui/PORT-MAP.md`: the surfaces, the host boundary and the work packages both experiments share.

## Run

```sh
cd experiments/rust-rune
export CARGO_TARGET_DIR=target/agent-<name>
cargo run                                   # the 1440x900 window, following the system appearance
cargo test
cargo clippy --all-targets -- -D warnings
cargo fmt --check
```

In the window, ⌘B collapses the sidebar to its rail and ⌘⇧T switches between light and dark.

## Snapshots

Debug builds take Rune's headless flags; a release build needs `--features tooling`. Nothing opens a window:

```sh
cargo run -- --list-scenes
cargo run -- --snap /tmp/rune-shell-dark.png  --scene shell --theme dark  --size 1440x900 --scale 2
cargo run -- --snap /tmp/rune-shell-light.png --scene shell --theme light --size 1440x900 --scale 2
```

| Scene               | State                                                          |
| ------------------- | -------------------------------------------------------------- |
| `shell`             | The fixture's first Chat open, Details panel                   |
| `light`, `dark`     | The same with the colour mode set instead of following the theme flag |
| `sidebar-collapsed` | The rail instead of the sidebar                                |
| `panel-closed`      | No side panel; the card takes the width                        |
| `focus`             | Both closed                                                    |
| `appearance-large`  | Chat text 16, sidebar text +2, Chat width 904                  |
| `panel-designs`     | The Designs tab                                                |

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

## Compared with the GPUI crate

Rendered with the commands above and the GPUI crate's headless snapshot, both at 1440x900 @2x. The geometry matches:
the top row is 46 high with its buttons centred on the traffic lights, the sidebar 304 with rows inset 8, 54 high at a
56 pitch, the card from 304 to 1116 with 12-point top corners, the panel from 1128, the Chat column 536 wide and
centred, the composer 24 above the window's bottom. Colours match in both schemes (both draw from DESIGN.md's
tables, which `theme::tests` reads), and both use SF Pro through the system font.

What differs, all content, not the toolkit:

- The transcript reads the data layer's fixture: plain alternating messages and activity rows. The GPUI fixture has
  markdown, tool rows, an approval card, code blocks, the pill row and the elapsed timer; those are WP-14 and WP-21 to
  WP-27.
- Sidebar rows have no pin icons or PR and branch badges yet (WP-19); the spinner stands still.
- The panel's tab reads "PR", not "PR #412", so all four tabs fit where GPUI clips "Artifact" at the window's edge.
  Details shows Environment and Context (and Background tasks when the Chat has some) but not Links, and its values
  come from the data fixture ("Victor XPro" and the full origin, where GPUI shows "This Mac").
- No film grain on `canvas`.
- The composer is a stand-in box (WP-24).
- The usage meters sit at a 32-point pitch where GPUI's land near 34.

Selection is one notch ahead of a plain port: a drag from one message into the next selects across them, as the web
app does (`El::selection_group`, `workspace::tests::a_drag_selects_across_messages`).
