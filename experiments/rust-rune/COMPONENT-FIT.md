# Rune fit check (R0)

What Milagre's desktop needs from a UI toolkit, and what Rune (`github.com/anomalyco/rune`, pinned at
`4f71f794681774c7887a323f9800516368c8e451` in `Cargo.toml`) gives for each. The GPUI answers are in
`../rust-gpui/COMPONENT-FIT.md`; the surfaces are the ones `../rust-gpui/PORT-MAP.md` section 2 lists.

Verdicts:

- **Ready**: Rune or rune-kit does it; Milagre themes it through `src/theme/kit.rs` and uses it.
- **Build on X**: Rune has the mechanism; a Milagre view or a small adapter goes on top.
- **Gap**: nothing in Rune; Milagre brings a crate or writes it.

Evidence is a path in the Rune checkout (`crates/<crate>/src/...`) or a test in this crate. Paths under `rune/` are
the `rune` crate, `kit/` is `rune-kit`, `edit/` is `rune-edit`.

## Summary

Rune covers more of Milagre than GPUI plus `gpui-component` did. Selection across messages, markdown with streaming,
syntax colours, Mermaid, the diff view, the terminal screen, system materials, native menus, file dialogs,
drag in and out, IME, AccessKit and the headless snapshot loop all ship in Rune or rune-kit. Three things don't:

- a web engine, now embedded Chromium (CEF) on Rune's raw window handle (see "Webview");
- a VT parser and PTY client for the terminal (Rune paints the grid, it doesn't parse escape sequences);
- an app bundler and update feed (`rune-cli` creates, checks and hot-reloads apps; it doesn't bundle).

No blocker found. The risks are in "Risks" below.

## Verdicts

| Need                                    | Verdict                         | Evidence                                                                                                                                                                                                 |
| --------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Layout, fills, borders, shadows, clip   | **Ready**                       | `El` in `rune/src/el.rs`, `rune/src/el/layout/`; this crate's shell (`src/workspace/`), `workspace::tests::design_a_geometry`                                                                            |
| Hover, press, cursor, focus rings       | **Ready**                       | `rune/src/el/handlers.rs`, `rune/src/el/focus.rs`; `ui::icon_button`                                                                                                                                     |
| Buttons, icon buttons                   | **Ready**                       | `kit/controls/actions.rs` (`Button`, `IconButton`)                                                                                                                                                       |
| Checkbox, radio, switch, segmented      | **Ready**                       | `kit/controls/{checkbox,radio,switch,segmented}.rs`; DESIGN.md has no switches, so `switch` stays unused                                                                                                 |
| Slider, number, date and time fields    | **Ready**                       | `kit/controls/{slider.rs,number_field/,date_picker/,time_field/}`                                                                                                                                        |
| Shortcut recorder, key caps             | **Ready**                       | `kit/controls/shortcut_recorder.rs`, `kit/containers/keybind.rs` (Settings › Keybindings)                                                                                                                |
| Badges, cards, accordion, collapsible   | **Ready**                       | `kit/containers/{badge,card,accordion,collapsible}.rs`                                                                                                                                                   |
| Tables, lists, trees                    | **Ready**                       | `kit/containers/table/`, `kit/containers/list.rs`, `kit/tree.rs` (Changes panel file tree)                                                                                                               |
| Tooltip                                 | **Ready**                       | `El::help` (`rune/src/el/help.rs`), styled by `kit/overlays/overlay.rs`; used on every `ui::icon_button`                                                                                                 |
| Popover, hover card                     | **Ready**                       | `kit/overlays/{popover,hover_card}.rs` with `popover_tests.rs` (outside press, Escape)                                                                                                                   |
| Menus, context menus, select, combobox  | **Ready**                       | `kit/overlays/{menu/,popup_menu.rs,select.rs,combobox.rs,popup_list.rs}`                                                                                                                                 |
| Dialogs, toasts                         | **Ready**                       | `kit/overlays/{dialog.rs,toast/}`                                                                                                                                                                        |
| Command palette                         | **Build on** `combobox`         | `kit/overlays/combobox.rs` (popover, text input, virtual rows, fuzzy order); Milagre's commands and groups go on top                                                                                     |
| Sidebar, split panes, tab strip         | **Build on** kit shell          | `kit/shell/{sidebar,split_pane,pane,tab_strip,titlebar,toolbar}.rs`; this crate draws design A itself, kit's `split_pane` is for resizable panels                                                        |
| Reorder, sortable                       | **Ready**                       | `kit/shell/reorder.rs`, `kit/sortable/` (Project and pinned order)                                                                                                                                       |
| One-line inputs, fields                 | **Ready**                       | `kit/controls/{text_input/,field.rs}` on `rune-edit`                                                                                                                                                     |
| Composer (rich text with pill chips)    | **Build on** `rune-edit`        | `edit/pills.rs` (atomic `Mark::Pill`, caret snapping), `edit/marks.rs`, `edit/history.rs`, `edit/multi_caret.rs`, `edit/rich_tests.rs`; `rune/src/el/pills.rs` draws the same chips in static text     |
| Secure fields                           | **Ready**                       | `edit/secure.rs`                                                                                                                                                                                         |
| Selectable text across messages         | **Ready**                       | `El::selection_group` (`rune/src/el/text/selection.rs`): one selection over every selectable text in tree order, across mounted and unmounted `virtual_rows`; `workspace::tests::a_drag_selects_across_messages` |
| Virtualized lists                       | **Ready**                       | `rune/src/el/virtual_rows.rs` (+ append, overscan, reveal tests), `rune/src/el/virtual_list.rs`; the sidebar list uses it                                                                                |
| Stick-to-bottom transcript              | **Ready**                       | `ScrollSpec::stick_bottom` (`rune/src/el/scroll.rs`), `rune/src/el/growth.rs`; the transcript uses it                                                                                                    |
| Markdown, GFM, streaming                | **Build on** kit markdown       | `kit/markdown.rs` (pulldown-cmark, GFM tables, tasks), `kit/markdown/stream.rs`; Milagre's file links, mentions and pills are extensions                                                                 |
| Find in Chat                            | **Build on** kit find           | `kit/markdown/find.rs`, `kit/search.rs`                                                                                                                                                                  |
| Code highlighting                       | **Ready**                       | `kit/syntax.rs` and the `rune-highlights` crate; map Shiki's ten buckets to `theme::SyntaxColors`                                                                                                        |
| Diff view, line comments                | **Ready**                       | `kit/diff/` (unified and split, word changes, expandable ranges, line annotations, a virtual list for 50k lines), `kit/line_selection.rs`                                                                |
| Code editor (file viewer)               | **Ready**                       | `kit/code_editor/`                                                                                                                                                                                       |
| Mermaid, math, charts                   | **Ready**                       | `kit/mermaid.rs` and `rune-mermaid`, `kit/math/`, `kit/chart/`                                                                                                                                           |
| Images, zoom                            | **Ready**                       | `rune/src/el/visuals/` (image), `rune/src/web_image.rs`, `kit/image_zoom/`, `kit/zoom_pan/` (Designs canvas pan and zoom)                                                                                |
| Motion, springs                         | **Ready**                       | `rune-motion` (render-thread animation), `rune/src/el/motion.rs`, `rune/src/motion_gate/` (reduced motion)                                                                                              |
| Terminal                                | **Build on** `grid`             | `rune/src/el/grid.rs`: `grid(cols, cell_w, cell_h, rows)`, `GridRow::cell/fill`, `grid_caret`. **Gap:** VT parsing and the PTY (alacritty_terminal, as the GPUI crate uses)                              |
| Native glass and sidebar materials      | **Ready**                       | `rune/src/system_material/macos.rs` (an NSVisualEffectView per material under the Metal layer, same CA transaction), `rune/src/el/backdrop.rs` (`El::system_material`, `El::backdrop_blur`)              |
| Native menus, menu bar, tray            | **Ready**                       | `rune/src/native_menu/` (`standard_macos.rs`, `key_equivalent.rs`), `rune/src/popup_menu/`, `rune/src/tray/`                                                                                             |
| Global shortcuts, notifications         | **Ready**                       | `rune/src/shortcuts/`, `rune-notify`                                                                                                                                                                     |
| IME                                     | **Ready**                       | `rune/src/platform/ime/` (`macos.rs`: NSTextInputClient), `edit/ime.rs`, `rune/src/platform/ime_tests.rs`                                                                                                |
| Accessibility                           | **Ready**                       | `rune/src/a11y/` (AccessKit adapter per window and overlay: NSAccessibility on macOS), `El::role/label`, `Runtime::accessibility_tree`                                                                    |
| Spellcheck                              | **Ready**                       | `rune-spell`, `rune/src/el/text/selection.rs` (spellcheck hooks)                                                                                                                                         |
| Window chrome, traffic lights           | **Ready**                       | `Chrome { full_size_content, traffic_lights, drag_regions }` (`rune/src/tooling.rs`), `rune/src/platform/macos/traffic_lights.rs`, `rune/src/window/titlebar.rs`; `app::run` sets them at (16, 16)       |
| Window drag regions                     | **Ready**                       | `El::window_drag`, `El::no_window_drag`; the top row is one                                                                                                                                              |
| Drag and drop in                        | **Ready**                       | `rune/src/platform/macos/drop.rs` (files, images and promises from other apps), `rune/src/el/drop.rs`                                                                                                    |
| Drag out, in-app drag                   | **Ready**                       | `rune/src/drag_out/`, `rune/src/app_drag.rs` (sidebar Chat onto a Link)                                                                                                                                  |
| File and message dialogs                | **Ready**                       | `rune/src/file_dialog.rs` (rfd on macOS, scripted in headless runs), `rune/src/message_dialog/`                                                                                                          |
| Clipboard, open URL, open path          | **Ready**                       | `rune/src/clipboard/`, `rune/src/open_url/`, `rune/src/open_path.rs`                                                                                                                                     |
| Video, audio, native surfaces           | **Build on** `rune-media`       | `rune-media` (video, audio, `native_surface`); the simulator viewer draws frames as images or a native surface                                                                                          |
| Headless snapshots, scenes, tests       | **Ready**                       | `AppSpec { scenes }`, `--snap/--scene/--theme/--size` (`rune/src/tooling.rs`), `Runtime` (`rune/src/runtime.rs`, `testing.rs`); `snapshot::tests` renders every scene                                    |
| Webview (Browser panel)                 | **Built** on raw view           | `src/platform/webview/` (CEF child views on `App::on_window` + `WindowHandle::with_raw_handle`, `cef` feature); see "Webview" below                                                                                    |
| Embedding Rune in native views          | **Ready** (not needed now)      | `rune/src/platform/embed.rs` (`LayerHost`: a CAMetalLayer driven by the host's display link)                                                                                                             |
| App bundle, updates                     | **Gap**                         | `rune-cli` (`crates/rune-cli/src/`) has new, check, doctor, watch and hot reload only; reuse the GPUI crate's bundle script and `UpdateMachine`                                                         |

## Theme bridge

`src/theme/kit.rs` builds a `rune_kit::kit::Kit` from `Kit::neutral(dark)` with Milagre's tokens, so every kit
component draws in Milagre's colours without a per-widget skin:

| Kit                                   | Milagre                                                           |
| ------------------------------------- | ----------------------------------------------------------------- |
| `Palette` surfaces, ink, lines        | `page`, `surface`, `field`, `ink`…`ink-4`, `line`, `line-strong`  |
| `Palette` accent, hover, selection    | `accent`, `hover`, `hover-2`, `accent-tint`                       |
| `StateColors` success, warning, error | `green`, `orange`, `red` with their tints                          |
| `Type`                                | the text steps in `typography.rs`, following Appearance           |
| `Radius` xs…xl                        | 4, 6, 8, 10, 14 (`metrics.rs`)                                    |
| `Elevation`                           | `shadow-btn`, `shadow-raised` (`elevation.rs`)                    |

`theme::tests::the_kit_carries_milagre_tokens` checks it. A kit widget whose look still differs from DESIGN.md gets a Milagre
wrapper in `src/ui/`, never a hex in a view.

## Webview

Rune has no web engine, so `src/platform/webview/` adds one on Rune's raw handle (WP-34):

1. `platform::launch` calls `webview::install` with a waker. On macOS that keeps the window's
   `AppKitWindowHandle` from `App::on_window(|w| w.with_raw_handle(..))`; its `ns_view` is the content view Rune's
   Metal layer sits in.
2. Views stay pure. The Browser panel reserves its page rect with `El::key("browser/page").on_layout(..)` and queues
   `PageCommand`s; `browser::flush` turns state into `WebSpec`s (source, session, rect, visible, radius) and
   `webview::sync` creates, moves, shows, hides or drops Chromium child views to match. Events (title, URL, loading, a
   failed load, `window.open`, ⌘ keys typed in the page) come back through `webview::drain` in the app's poll.
3. Up to eight pages stay alive (the most recent tabs); only the front tab is visible. A session is a Chromium
   request context per computer, in its own profile folder, plus, for another computer's pages, a SOCKS5 proxy
   through it. Each Chat page is offered over the DevTools protocol (`webview::cdp`), as main's `cdp-proxy` does.
4. Headless runs, snapshots, tests and builds without the `cef` feature use `Recorder`, which keeps the specs and commands so tests can check them; the
   panel draws a stand-in (globe and URL) where no native page draws.

The limit is the same as on GPUI: a native child view is above the Metal layer, so Rune overlays can't draw over the
page. `browser::covered` hides every page while a menu, popover, dialog, the palette, Settings, the gallery or a
preview is open, as the GPUI crate did (`a27dbe2d`). Main renders Artifact pages and inline HTML replies in iframes,
not webviews; `WebSource::Html` and the `milagre-artifact` protocol are there for the Artifacts card, which doesn't
use them yet.

## Risks

- **Pre-release.** Rune has no published release; the crate pins a git rev. Upgrades are a deliberate bump with the
  snapshot scenes rerun.
- **Webview layering** (above): pages hide under every overlay instead of drawing beneath it.
- **Terminal parsing.** `grid` paints cells, not bytes; the VT state machine (alacritty_terminal) and the daemon PTY
  client are still Milagre's.
- **No grain.** DESIGN.md's film grain on `canvas` isn't drawn yet; `rune-fx` or a shader element (`rune/src/el/shader.rs`)
  can do it.
- **Packaging.** No bundler in `rune-cli`; WP-56 stays its own package.
