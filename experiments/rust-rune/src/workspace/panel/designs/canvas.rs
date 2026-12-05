//! The Artifact panel's header (`DockHeader`, `PageMenu`) and Paradise itself (`ArtifactCanvas`, `CanvasBody`): the
//! dot grid, the group labels, every frame, the zoom bar with the canvas's tools, and the states before there is a
//! design to show.

use rune::{El, Key, KeyEvent, Mods, Phase, Pixels, Tx, col, el, row, text};

use super::board::{self, Board, View};
use super::{Page, Tool, frame, page};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::elevation::{shadow_raised, with_shadows};
use crate::theme::metrics::HEADER_HEIGHT;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_13, weight};
use crate::ui::button::{IconButton, IconSide, Toggle};
use crate::ui::overlay::menu::{Choice, select_text};
use crate::ui::overlay::{Layer, Spot};
use crate::workspace::dock::{PanelKind, cards};
use crate::workspace::{CHROME_HEIGHT, GUTTER, dock_room};

/// `PARADISE_NAME`.
pub const PARADISE: &str = "Paradise";
pub const CANVAS_KEY: &str = "designs/canvas";
const PAGE_MENU: &str = "designs/page-menu";
const OPEN_LIBRARY: &str = "Open Designs";

fn dot_tile() -> Pixels {
    let side = 24;
    let mut rgba = vec![0u8; side * side * 4];
    for (x, y) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
        let i = (y * side + x) * 4;
        rgba[i..i + 4].copy_from_slice(&[255, 255, 255, 255]);
    }
    Pixels::from_rgba(side as u32, side as u32, rgba)
}

thread_local! {
    static DOTS: Pixels = dot_tile();
}

/// The panel card's width beside the Chat, or over it when expanded.
fn card_width(s: &State) -> f32 {
    let room = dock_room(s);
    let gaps = cards::CARD_GAP * s.dock.open_panels().len() as f32;
    let widths = s.dock.widths(room - gaps);
    let own = widths.iter().find(|(kind, _)| *kind == PanelKind::Artifacts).map_or(0.0, |(_, w)| *w);
    if s.designs.expanded { cards::chat_width(&s.dock, room) + cards::CARD_GAP + own } else { own }
}

/// The canvas's size in points: the card under its header.
pub fn canvas_size(s: &State) -> (f32, f32) {
    if let Some(size) = s.designs.size {
        return size;
    }
    if s.designs_page_open() {
        return ((dock_room(s) - page::RAIL).max(1.0), (s.window()[1] - CHROME_HEIGHT - page::TOP_BAR).max(1.0));
    }
    let height = s.window()[1] - CHROME_HEIGHT - GUTTER - HEADER_HEIGHT;
    (card_width(s).max(1.0), height.max(1.0))
}

/// What the page menu offers: Paradise, then each library page, then Open Designs.
fn choices(s: &State) -> Vec<(Option<&'static str>, String)> {
    let mut out = vec![(None, PARADISE.to_owned())];
    out.extend(s.designs.library.iter().map(|p| (Some("Project library"), p.name.clone())));
    if !s.designs.library.is_empty() {
        out.push((Some("Project library"), OPEN_LIBRARY.to_owned()));
    }
    out
}

fn title(look: Look, label: &str, detail: Option<&str>) -> El {
    let t = look.t;
    row()
        .key("designs/title")
        .min_w(0.0)
        .child(text(label.to_owned()).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink).nowrap())
        .children(detail.map(|d| text(format!(" · {d}")).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink3).truncate()))
}

fn page_menu(s: &State, look: Look, layer: &mut Layer) -> El {
    let options = choices(s);
    let shown = match &s.designs.page {
        Page::Canvas => 0,
        Page::Library(id) => s.designs.library.iter().position(|p| &p.id == id).map_or(0, |i| i + 1),
        Page::LibraryAll => 0,
    };
    let detail = match &s.designs.page {
        Page::Library(id) => s.designs.library.iter().find(|p| &p.id == id).map(|p| p.name.clone()),
        Page::Canvas | Page::LibraryAll => None,
    };
    let label = if detail.is_some() { "Project library" } else { PARADISE };
    if options.len() < 2 {
        return title(look, label, detail.as_deref());
    }
    let list: Vec<Choice> = options.iter().map(|(group, label)| Choice { group: *group, label }).collect();
    let menu_label = format!("{}. Choose what the panel shows", options[shown].1);
    select_text(
        look,
        Spot::of(&s.surfaces, PAGE_MENU, &menu_label),
        title(look, label, detail.as_deref()),
        &list,
        shown,
        |s: &mut State| &mut s.surfaces,
        move |s: &mut State, index, _| {
            if index == 0 {
                s.designs_page(Page::Canvas);
            } else if let Some(p) = s.designs.library.get(index - 1) {
                let id = p.id.clone();
                s.designs_page(Page::Library(id));
            } else {
                s.designs_page_show();
            }
        },
        layer,
    )
}

/// `DockHeader` on the canvas: the page menu, Expand or Shrink, Close.
pub fn header(s: &State, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let expanded = s.designs.expanded;
    let icon = if s.designs.library_open() { &icons::LIBRARY } else { &icons::PAINT_BOARD };
    row()
        .key("designs/header")
        .h(HEADER_HEIGHT)
        .w_full()
        .px(12.0)
        .gap(4.0)
        .items_center()
        .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
        .child(icons::glyph(icon, IconSize::S14, t.ink))
        .child(row().ml(4.0).grow(1.0).min_w(0.0).gap(8.0).items_center().child(page_menu(s, look, layer)))
        .child(
            IconButton::new(
                "designs/expand",
                if expanded { &icons::ARROW_SHRINK_01 } else { &icons::ARROW_EXPAND_01 },
                if expanded { "Show the Chat beside the artifact" } else { "Fill the window with the artifact" },
            )
            .size(IconSide::S24)
            .toggle(if expanded { Toggle::On } else { Toggle::Off })
            .on_press(|s: &mut State, _| s.designs.expanded = !s.designs.expanded)
            .build(look),
        )
        .child(
            IconButton::new("designs/close", &icons::CANCEL_01, "Close the Artifact panel")
                .size(IconSide::S24)
                .on_press(|s: &mut State, _| {
                    s.designs.expanded = false;
                    s.dock.close(PanelKind::Artifacts);
                })
                .build(look),
        )
}

/// The card's header and body; `drawn` false leaves the dock card empty while the expanded card draws it.
pub fn content(s: &State, look: Look, layer: &mut Layer, drawn: bool) -> (Option<El>, El) {
    if !drawn {
        return (Some(el().h(HEADER_HEIGHT)), el());
    }
    (Some(header(s, look, layer)), canvas(s, look, layer))
}

/// Expanded: the card over the Chat, up to its own right edge.
pub fn expanded_card(s: &State, look: Look, layer: &mut Layer) -> Option<El> {
    if !s.designs.expanded || !s.dock.is_open(PanelKind::Artifacts) {
        return None;
    }
    let width = card_width(s);
    let height = (s.window()[1] - CHROME_HEIGHT - GUTTER).max(0.0);
    let card = cards::card_with(look, PanelKind::Artifacts, width, content(s, look, layer, true), |s: &mut State| &mut s.dock);
    Some(el().key("designs/expanded").absolute(0.0, 0.0).w(width).h(height).child(card))
}

fn zoom_with(s: &mut State, factor: f64, x: f32, y: f32) {
    let (w, h) = canvas_size(s);
    let view = s.designs.view_in(w as f64, h as f64);
    s.designs.view = Some(view.zoom_at(factor, x as f64, y as f64));
}

fn pan_drag(s: &mut State, drag: &rune::Drag) {
    match drag.phase {
        Phase::Down => {
            let (w, h) = canvas_size(s);
            s.designs.pan = Some(s.designs.view_in(w as f64, h as f64));
        }
        Phase::Move | Phase::Up => {
            if let Some(start) = s.designs.pan {
                s.designs.view = Some(View { x: start.x + drag.dx as f64, y: start.y + drag.dy as f64, ..start });
            }
            if drag.phase == Phase::Up {
                s.designs.pan = None;
            }
        }
    }
}

fn moved(drag: &rune::Drag) -> bool {
    drag.dx.hypot(drag.dy) >= board::TAP_SLOP
}

/// The canvas's keys (`useCanvasKeys`, `useCommentKey`): V, H, C, the zoom keys, Escape.
fn key(s: &mut State, event: &KeyEvent) -> bool {
    let plain = event.mods == Mods::default() || event.mods == Mods { shift: true, ..Mods::default() };
    match &event.key {
        Key::Escape => s.designs_escape(),
        Key::Text(c) if plain && s.designs.draft.is_none() && s.designs.editing.is_none() && s.designs.open.is_none() => {
            match c.to_ascii_lowercase().as_str() {
                "v" => s.designs_tool(Tool::Pointer),
                "h" => s.designs_tool(if s.designs.tool == Tool::Hand { Tool::Pointer } else { Tool::Hand }),
                "c" if !s.designs.library_open() => s.designs_toggle_comment(),
                _ => return false,
            }
        }
        _ => return false,
    }
    true
}

fn dots(look: Look, view: View, w: f32, h: f32) -> El {
    let step = board::dot_step(view.scale) as f32;
    let ox = (view.x as f32).rem_euclid(step) - step;
    let oy = (view.y as f32).rem_euclid(step) - step;
    DOTS.with(|tile| el().absolute(ox, oy).w(w + 2.0 * step).h(h + 2.0 * step).pixels_tile(tile, [step, step]).pixels_tint(look.t.line))
        .a11y_hidden()
}

fn group_labels(look: Look, board: &Board, view: View) -> Vec<El> {
    let t = look.t;
    board
        .sections
        .iter()
        .map(|section| {
            let (x, y) = view.to_screen(section.label.x, section.label.y);
            let width = (section.label.w * view.scale) as f32;
            let name = section.group.clone().unwrap_or_else(|| "Ungrouped".to_owned());
            row()
                .key(format!("designs/group/{name}"))
                .role("heading")
                .absolute(x as f32, y as f32)
                .w(width.max(1.0))
                .h(board::GROUP_LABEL as f32)
                .pb(8.0)
                .gap(8.0)
                .items_end()
                .child(
                    text(name).font(look.ui(weight(TEXT_13, MEDIUM))).color(if section.group.is_some() { t.ink2 } else { t.ink3 }).nowrap(),
                )
                .child(text(section.count.to_string()).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink3).nowrap())
                .child(row().grow(1.0).min_w(24.0).h(16.0).items_center().child(el().w_full().h(1.0).fill(t.line)))
        })
        .collect()
}

/// `LiveDesignWaiting`: the panel is open and the agent hasn't saved a design yet.
fn waiting(s: &State, look: Look) -> El {
    let t = look.t;
    let agent = s.designs_agent_name();
    col().key("designs/waiting").role("status").absolute(0.0, 0.0).w_full().h_full().center().child(
        row()
            .gap(8.0)
            .items_center()
            .child(el().size(6.0, 6.0).radius(3.0).fill(frame::agent_color(look, &agent)))
            .child(text(format!("{agent} is designing\u{2026}")).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink3)),
    )
}

fn status(look: Look, words: String) -> El {
    col()
        .key("designs/status")
        .role("status")
        .absolute(0.0, 0.0)
        .w_full()
        .h_full()
        .center()
        .child(text(words).font(look.ui(weight(TEXT_13, REGULAR))).color(look.t.ink3).wrap().max_w(320.0).align(rune::Align::Center))
}

/// Paradise: the board under the zoom bar.
pub fn canvas(s: &State, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let (w, h) = canvas_size(s);
    let d = &s.designs;
    let view = d.view_in(w as f64, h as f64);
    let rows = d.rows();
    let sizes: std::collections::HashMap<String, (f64, f64)> = d.designs().iter().map(|x| (x.id.clone(), d.size_of(x))).collect();
    let board = board::layout(&rows, view.scale, |id| sizes.get(id).copied().unwrap_or((1280.0, 800.0)));
    let hand = d.tool == Tool::Hand;
    let mut root = el()
        .key(CANVAS_KEY)
        .role("application")
        .on_layout(|s: &mut State, r: [f32; 4]| s.designs.size = Some((r[2].max(1.0), r[3].max(1.0))))
        .label(PARADISE)
        .w_full()
        .h_full()
        .fill(t.canvas)
        .clip_soft(0.0)
        .focusable(true)
        .cursor(if d.pan.is_some() { rune::Cursor::Grabbing } else { rune::Cursor::Grab })
        .on_key(|s: &mut State, event: &KeyEvent, _: &mut Tx| key(s, event))
        .on_wheel(|s: &mut State, wheel: rune::WheelEvent, _: &mut Tx| {
            if wheel.mods.cmd || wheel.mods.ctrl {
                zoom_with(s, (wheel.dy as f64 * 0.01).exp(), wheel.x, wheel.y);
            } else {
                let (w, h) = canvas_size(s);
                let view = s.designs.view_in(w as f64, h as f64);
                s.designs.view = Some(View { x: view.x + wheel.dx as f64, y: view.y + wheel.dy as f64, ..view });
            }
            true
        })
        .on_magnify(|s: &mut State, m: rune::MagnifyEvent, _: &mut Tx| {
            zoom_with(s, 1.0 + m.delta as f64, m.x, m.y);
            true
        })
        .on_drag(|s: &mut State, drag: &mut rune::Drag, tx: &mut Tx| {
            if drag.phase == Phase::Down {
                tx.focus(CANVAS_KEY, false);
            }
            if drag.phase == Phase::Up && !moved(drag) {
                s.designs.active = None;
                s.designs.draft = None;
                s.designs.open = None;
            }
            pan_drag(s, drag);
        })
        .child(dots(look, view, w, h))
        .children(group_labels(look, &board, view));
    let designs = d.designs();
    let raised = |id: &str| d.hovered(id) || d.deleting.as_ref().is_some_and(|(x, _)| x == id);
    let (front, back): (Vec<_>, Vec<_>) = board.frames.iter().partition(|p| raised(&p.id));
    for placed in back.into_iter().chain(front) {
        let Some(design) = designs.iter().find(|x| x.id == placed.id) else { continue };
        let row = &rows[placed.row];
        root = root.child(frame::frame(s, look, layer, design, row, placed, view, hand));
    }
    root = root.children(frame::overlays(s, look, layer, &designs, &board, view));
    if !d.library_open() {
        match &d.list {
            None => {}
            Some(Err(error)) => root = root.child(status(look, error.clone())),
            Some(Ok(_)) if designs.is_empty() => root = root.child(waiting(s, look)),
            Some(Ok(_)) => {}
        }
    }
    root.child(zoom_bar(s, look, view, (w, h))).children(d.error.as_ref().map(|e| error_note(look, e, w, h)))
}

fn error_note(look: Look, words: &str, w: f32, h: f32) -> El {
    let t = look.t;
    with_shadows(
        row()
            .key("designs/error")
            .role("alert")
            .absolute(w - 16.0 - 280.0, h - 16.0 - 36.0)
            .w(280.0)
            .px(12.0)
            .py(8.0)
            .radius(crate::theme::metrics::RADIUS_CONTROL)
            .fill(t.surface)
            .child(text(words.to_owned()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.red_ink).wrap()),
        shadow_raised(t),
    )
}

/// A tool's words: its name, its tooltip and the key that picks it.
struct Words<'a>(&'a str, &'a str, &'a str);

fn tool_button(look: Look, key: &str, words: Words, icon: &'static rune::Icon, pressed: bool, accent: bool) -> El {
    let t = look.t;
    let Words(label, tip, hint) = words;
    let (fill, ink) = if !pressed {
        (None, t.ink2)
    } else if accent {
        (Some(t.accent_tint), t.accent_ink)
    } else {
        (Some(t.hover2), t.ink)
    };
    let mut e = row()
        .key(key.to_owned())
        .role("button")
        .label(label.to_owned())
        .help(tip.to_owned())
        .help_keys([hint.to_owned()])
        .checked(pressed)
        .size(28.0, 28.0)
        .radius(14.0)
        .center()
        .no_window_drag()
        .child(icons::glyph(icon, IconSize::S16, ink));
    e = match fill {
        Some(fill) => e.fill(fill),
        None => e.hover(t.hover),
    };
    e
}

fn divider(look: Look) -> El {
    el().mx(2.0).w(1.0).h(16.0).fill(look.t.line).a11y_hidden()
}

fn pill(look: Look, key: &str, label: &str, icon: &'static rune::Icon, enabled: bool) -> El {
    let t = look.t;
    row()
        .key(key.to_owned())
        .role("button")
        .label(label.to_owned())
        .help(label.to_owned())
        .size(28.0, 28.0)
        .radius(14.0)
        .center()
        .hover(t.hover)
        .no_window_drag()
        .disabled(!enabled)
        .child(icons::glyph(icon, IconSize::S16, if enabled { t.ink3 } else { t.ink4 }).group_color(t.ink))
        .hover_group()
}

/// `ZoomBar` with `CanvasTools` leading: Pointer, Hand, Comment, then the zoom.
fn zoom_bar(s: &State, look: Look, view: View, size: (f32, f32)) -> El {
    let t = look.t;
    let tool = s.designs.tool;
    let library = s.designs.library_open();
    let comment_label = if tool == Tool::Comment { "Stop commenting" } else { "Comment on a design" };
    let tools = row()
        .key("designs/tools")
        .role("group")
        .label("Paradise tools")
        .gap(2.0)
        .items_center()
        .child(
            tool_button(
                look,
                "designs/tool/view",
                Words("View and try designs", "View and try designs", "V"),
                &icons::CURSOR_01,
                tool == Tool::Pointer,
                false,
            )
            .on_press(|s: &mut State| s.designs_tool(Tool::Pointer)),
        )
        .child(
            tool_button(
                look,
                "designs/tool/hand",
                Words("Move around", if tool == Tool::Hand { "Stop moving around" } else { "Move around" }, "H"),
                &icons::HAND,
                tool == Tool::Hand,
                false,
            )
            .on_press(|s: &mut State| {
                let next = if s.designs.tool == Tool::Hand { Tool::Pointer } else { Tool::Hand };
                s.designs_tool(next);
            }),
        )
        .children((!library).then(|| {
            tool_button(
                look,
                "designs/tool/comment",
                Words(comment_label, comment_label, "C"),
                &icons::COMMENT_01,
                tool == Tool::Comment,
                true,
            )
            .disabled(s.composer.chat.is_none())
            .on_press(|s: &mut State| s.designs_toggle_comment())
        }));
    let percent = format!("{}%", (view.scale * 100.0).round());
    let bar = row()
        .key("designs/zoom-bar")
        .gap(2.0)
        .padding(4.0)
        .items_center()
        .radius(999.0)
        .fill(t.surface)
        .child(tools)
        .child(divider(look))
        .child(
            pill(look, "designs/zoom-out", "Zoom out", &icons::MINUS_SIGN, true)
                .on_press(move |s: &mut State| s.designs_zoom_by(1.0 / board::ZOOM_STEP, size)),
        )
        .child(
            row()
                .key("designs/zoom")
                .role("button")
                .label("Zoom to 100%")
                .h(28.0)
                .w(48.0)
                .radius(14.0)
                .center()
                .hover(t.hover)
                .no_window_drag()
                .on_press(move |s: &mut State| s.designs_zoom_to(1.0, size))
                .child(text(percent).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink).nowrap()),
        )
        .child(
            pill(look, "designs/zoom-in", "Zoom in", &icons::PLUS_SIGN, true)
                .on_press(move |s: &mut State| s.designs_zoom_by(board::ZOOM_STEP, size)),
        )
        .child(divider(look))
        .child(pill(look, "designs/fit", "Fit every design", &icons::FIT_TO_SCREEN, true).on_press(|s: &mut State| s.designs_fit()));
    row().absolute(0.0, size.1 - 16.0 - 36.0).w(size.0).justify_center().child(with_shadows(bar, shadow_raised(t)))
}

impl State {
    /// The agent's name the panel shows on its cursor and while waiting.
    pub fn designs_agent_name(&self) -> String {
        crate::data::Provider::from_id(self.composer.provider).map_or_else(|| "Agent".to_owned(), |p| p.name().to_owned())
    }

    /// The panel's page menu's Open Designs: the Designs page on the open Chat's Project.
    pub fn designs_page_show(&mut self) {
        page::open(self);
    }
}
