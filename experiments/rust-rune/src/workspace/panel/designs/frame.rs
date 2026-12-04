//! One design on the canvas (`DesignFrame`): the header over it at screen size (option letter, title, chips), the
//! controls that float over its top edge while the pointer is on it (versions, Delete, Choose), its body drawn at the
//! board's zoom, and over every frame the comment pins and the agent's cursor while a new version replays in.

use rune::{Color, Drag, El, Phase, Tx, el, row, text};

use super::board::{self, Board, Placed, View};
use super::model::{self, Row, Summary};
use super::{Shown, Tool, comments, render};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::logic::design_layout::{DesignDocument, Layout};
use crate::theme::Look;
use crate::theme::elevation::{shadow_raised, with_shadows};
use crate::theme::metrics::{RADIUS_CHIP, RADIUS_CONTROL, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_11, TEXT_12, weight};
use crate::ui::button::{Button, IconButton, IconSide, Size, Variant};
use crate::ui::overlay::Layer;

/// `rounded-card` and `border-2`, in board points.
const BODY_RADIUS: f32 = 10.0;
const BODY_BORDER: f32 = 2.0;
/// `MIN_AREA`: a drag shorter than this on either side places a pin, not an area.
const MIN_AREA: f32 = 8.0;

/// `AGENT_COLORS`, else the accent.
pub fn agent_color(look: Look, agent: &str) -> Color {
    let hex = match agent {
        "Claude" => "#D97757",
        "Codex" => "#3941FF",
        "Antigravity" => "#3186FF",
        _ => return look.t.accent,
    };
    rune::color::hex(hex).unwrap_or(look.t.accent)
}

/// `dimmedInRow`: another design in the same row is chosen.
fn dimmed(row: &Row, id: &str, chosen: Option<&(String, u64)>) -> bool {
    chosen.is_some_and(|(c, _)| c != id && row.designs.iter().any(|d| &d.id == c))
}

fn chip(look: Look, key: String, words: &str) -> El {
    let t = look.t;
    row()
        .key(key)
        .h(20.0)
        .px(6.0)
        .items_center()
        .radius(RADIUS_CHIP)
        .fill(t.field)
        .child(text(words.to_owned()).font(look.ui(weight(TEXT_11, MEDIUM))).color(t.ink2).nowrap())
}

/// `DesignFrameChips`.
fn chips(look: Look, key: &str, interactive: bool, active: bool, tight: bool, (version, last): (u64, u64), chosen: bool) -> Vec<El> {
    let t = look.t;
    let mut out = Vec::new();
    if interactive {
        let mut live = row()
            .key(format!("{key}/interactive"))
            .label(if active { "Live" } else { "Interactive" })
            .help(if active {
                "Live: clicks go to the design. Click outside it to let go."
            } else {
                "Interactive: click the design to try it"
            })
            .h(20.0)
            .gap(4.0)
            .items_center()
            .radius(RADIUS_CHIP)
            .fill(t.field)
            .child(el().size(6.0, 6.0).radius(3.0).fill(if active { t.green } else { t.ink4 }));
        live = if tight { live.w(20.0).justify_center() } else { live.px(6.0) };
        if !tight {
            live =
                live.child(text(if active { "Live" } else { "Interactive" }).font(look.ui(weight(TEXT_11, MEDIUM))).color(t.ink2).nowrap());
        }
        out.push(live);
    }
    if last > 1 {
        out.push(chip(look, format!("{key}/version-chip"), &format!("v{version}")).help(format!("Version {version} of {last}")));
    }
    if chosen {
        out.push(
            row()
                .key(format!("{key}/chosen"))
                .h(20.0)
                .px(6.0)
                .gap(4.0)
                .items_center()
                .radius(RADIUS_CHIP)
                .fill(t.ink)
                .child(icons::glyph(&icons::TICK_02, IconSize::S12, t.on_ink))
                .child(text("Chosen").font(look.ui(weight(TEXT_11, SEMIBOLD))).color(t.on_ink).nowrap()),
        );
    }
    out
}

fn moved(drag: &Drag) -> bool {
    drag.dx.hypot(drag.dy) >= board::TAP_SLOP
}

/// A press and drag on a body: a pin or an area in comment mode, a pan with Hand or past the tap slop, else the
/// first tap makes the design active.
fn body_drag(s: &mut State, design: &Summary, drag: &Drag, tx: &mut Tx) {
    let w = drag.w.max(1.0);
    let h = drag.h.max(1.0);
    match s.designs.tool {
        Tool::Comment => match drag.phase {
            Phase::Down => s.designs.marking = Some((design.id.clone(), drag.start_x / w, drag.start_y / h, drag.x / w, drag.y / h)),
            Phase::Move => {
                if let Some(mark) = &mut s.designs.marking {
                    mark.3 = drag.x.clamp(0.0, w) / w;
                    mark.4 = drag.y.clamp(0.0, h) / h;
                }
            }
            Phase::Up => {
                s.designs.marking = None;
                if drag.cancelled() {
                    return;
                }
                let (x0, y0) = (drag.start_x.clamp(0.0, w), drag.start_y.clamp(0.0, h));
                let (x1, y1) = (drag.x.clamp(0.0, w), drag.y.clamp(0.0, h));
                let area = ((x1 - x0).abs() >= MIN_AREA && (y1 - y0).abs() >= MIN_AREA)
                    .then(|| ((x1 - x0).abs() as f64 / w as f64, (y1 - y0).abs() as f64 / h as f64));
                let (x, y) = if area.is_some() { (x0.min(x1), y0.min(y1)) } else { (x0, y0) };
                s.designs_pin(design, x as f64 / w as f64, y as f64 / h as f64, area);
                tx.focus(comments::DRAFT_KEY, false);
            }
        },
        Tool::Pointer if drag.phase == Phase::Up && !moved(drag) && s.designs.pan.is_some() => {
            s.designs.pan = None;
            s.designs.active = Some(design.id.clone());
            s.designs.open = None;
            s.designs.draft = None;
            tx.focus(super::canvas::CANVAS_KEY, false);
        }
        _ => {
            if drag.phase == Phase::Down {
                tx.focus(super::canvas::CANVAS_KEY, false);
            }
            let (cw, ch) = super::canvas::canvas_size(s);
            match drag.phase {
                Phase::Down => s.designs.pan = Some(s.designs.view_in(cw as f64, ch as f64)),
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
    }
}

/// What a body shows: the replay's step, else the shown version, else its state.
fn drawn<'a>(s: &'a State, design: &Summary, shown: Option<&'a Result<Shown, String>>) -> Result<(&'a DesignDocument, &'a Layout), String> {
    if let Some(replay) = &s.designs.replay
        && replay.id == design.id
        && s.designs.version_of(design) == replay.version
        && let Some(index) = replay.step(s.designs.clock)
    {
        let (doc, layout, _) = &replay.steps[index];
        return Ok((doc, layout));
    }
    match shown {
        Some(Ok(Shown { loaded, layout: Some(layout), .. })) => match &loaded.document {
            Some(doc) => Ok((doc, layout)),
            None => Err(loaded.problem.clone().unwrap_or_else(|| "Loading\u{2026}".into())),
        },
        Some(Ok(Shown { loaded, .. })) => Err(loaded.problem.clone().unwrap_or_else(|| "Loading\u{2026}".into())),
        Some(Err(error)) => Err(error.clone()),
        None => Err("Loading\u{2026}".into()),
    }
}

fn body(s: &State, look: Look, design: &Summary, placed: &Placed, view: View, border: Color, dim: bool) -> El {
    let t = look.t;
    let scale = view.scale as f32;
    let (bw, bh) = ((placed.body.w * view.scale) as f32, (placed.body.h * view.scale) as f32);
    let radius = BODY_RADIUS * scale;
    let inner = match drawn(s, design, s.designs.shown(design)) {
        Ok((doc, layout)) => el()
            .absolute(0.0, 0.0)
            .w(doc.width as f32)
            .h(doc.height as f32)
            .origin(0.0, 0.0)
            .scale(scale)
            .child(render::document(doc, layout)),
        Err(words) => el().absolute(0.0, 0.0).w(bw).h(bh).center().px(16.0 * scale).child(
            text(words)
                .font(rune::TextStyle { size: 24.0 * scale, ..look.ui(weight(TEXT_12, REGULAR)) })
                .color(t.ink3)
                .wrap()
                .align(rune::Align::Center),
        ),
    };
    let id = design.id.clone();
    let title = design.title.clone();
    let summary = design.clone();
    let surface = with_shadows(el().absolute(0.0, 0.0).w(bw).h(bh).radius(radius).fill(t.paper), shadow_raised(t))
        .child(el().w_full().h_full().clip_rounded(radius).child(inner))
        .child(el().absolute(0.0, 0.0).w(bw).h(bh).radius(radius).border(BODY_BORDER * scale, border));
    let mut shield = el()
        .key(format!("designs/frame/{id}/body"))
        .role("button")
        .label(format!("Interact with {title}"))
        .absolute(0.0, board::HEADER as f32)
        .w(bw)
        .h(bh)
        .no_window_drag()
        .cursor(if s.designs.tool == Tool::Comment { rune::Cursor::Crosshair } else { rune::Cursor::Grab })
        .on_drag(move |s: &mut State, drag: &mut Drag, tx: &mut Tx| body_drag(s, &summary, drag, tx))
        .child(surface);
    if dim {
        shield = shield.opacity(0.45);
    }
    shield
}

fn version_controls(look: Look, key: &str, id: &str, title: &str, version: u64, last: u64, note: String) -> Vec<El> {
    let t = look.t;
    let (back, next) = (id.to_owned(), id.to_owned());
    vec![
        IconButton::new(format!("{key}/previous"), &icons::ARROW_LEFT_01, format!("Previous version of {title}"))
            .tooltip("Previous version")
            .size(IconSide::S24)
            .disabled(version <= 1)
            .on_press(move |s: &mut State, _| s.designs_version(&back, Some(version - 1)))
            .build(look),
        text(format!("v{version} of {last}{note}"))
            .key(format!("{key}/version"))
            .font(look.ui(weight(TEXT_12, REGULAR)))
            .color(t.ink3)
            .nowrap(),
        IconButton::new(format!("{key}/next"), &icons::ARROW_RIGHT_01, format!("Next version of {title}"))
            .tooltip("Next version")
            .size(IconSide::S24)
            .disabled(version >= last)
            .on_press(move |s: &mut State, _| s.designs_version(&next, (version + 1 < last).then_some(version + 1)))
            .build(look),
    ]
}

fn delete_controls(s: &State, look: Look, key: &str, id: &str, title: &str) -> Vec<El> {
    let t = look.t;
    let library = s.designs.library_open();
    match &s.designs.deleting {
        Some((deleting, busy)) if deleting == id => {
            let busy = *busy;
            let target = id.to_owned();
            vec![
                Button::new(
                    format!("{key}/delete-confirm"),
                    if busy {
                        if library { "Removing\u{2026}" } else { "Deleting\u{2026}" }
                    } else if library {
                        "Remove"
                    } else {
                        "Delete"
                    },
                )
                .variant(Variant::Danger)
                .size(Size::Xs)
                .disabled(busy)
                .on_press(move |s: &mut State, _| s.designs_delete(&target))
                .build(look)
                .label(if library {
                    format!("Remove {title} from the Project library for every Chat")
                } else {
                    format!("Delete {title} and every version")
                }),
                Button::new(format!("{key}/delete-cancel"), "Cancel")
                    .variant(Variant::Ghost)
                    .size(Size::Xs)
                    .disabled(busy)
                    .on_press(|s: &mut State, _| s.designs.deleting = None)
                    .build(look),
            ]
        }
        _ => {
            let target = id.to_owned();
            vec![
                row()
                    .key(format!("{key}/delete"))
                    .role("button")
                    .label(if library { format!("Remove {title} from the Project library") } else { format!("Delete {title}") })
                    .help(if library { "Remove from the Project library" } else { "Delete design" })
                    .size(24.0, 24.0)
                    .radius(RADIUS_CONTROL)
                    .center()
                    .hover(t.red.alpha(0.12))
                    .no_window_drag()
                    .on_press(move |s: &mut State| s.designs.deleting = Some((target.clone(), false)))
                    .child(icons::glyph(&icons::DELETE_02, IconSize::S14, t.red_ink)),
            ]
        }
    }
}

/// The controls over the frame's top edge (`artifact-frame-controls`).
fn controls(s: &State, look: Look, key: &str, design: &Summary, shown: Option<&Shown>, version: u64, sent: bool) -> El {
    let t = look.t;
    let last = shown.map_or(design.version, |x| x.loaded.latest).max(design.version);
    let title = shown.map_or(design.title.as_str(), |x| x.loaded.title.as_str());
    let mut note = String::new();
    if let Some(kit) = shown.map(|x| x.loaded.kit.as_str()).filter(|k| !k.is_empty()) {
        note.push_str(&format!("  {kit}"));
    }
    if s.designs.library_open() {
        let edits = shown.map_or(&design.edits, |x| &x.loaded.edits);
        let label = model::edit_label(edits, Some(version), None);
        if !label.is_empty() {
            note.push_str(&format!("  {label}"));
        }
    }
    let can_choose = !s.designs.library_open() && s.composer.chat.is_some();
    let (id, name) = (design.id.clone(), title.to_owned());
    let hover_id = design.id.clone();
    with_shadows(
        row()
            .key(format!("{key}/controls"))
            .on_hover_change(move |s: &mut State, on: bool, _: &mut Tx| {
                if on {
                    s.designs.hover_controls = Some(hover_id.clone());
                } else if s.designs.hover_controls.as_deref() == Some(hover_id.as_str()) {
                    s.designs.hover_controls = None;
                }
            })
            .absolute(6.0, board::HEADER as f32 + 6.0)
            .padding(4.0)
            .gap(4.0)
            .items_center()
            .radius(RADIUS_CONTROL)
            .fill(t.surface)
            .children(version_controls(look, key, &design.id, title, version, last, note))
            .children(delete_controls(s, look, key, &design.id, title))
            .children((!sent && can_choose).then(|| {
                row()
                    .key(format!("{key}/choose"))
                    .role("button")
                    .label(format!("Choose {name}, version {version}"))
                    .h(24.0)
                    .px(8.0)
                    .gap(6.0)
                    .items_center()
                    .radius(RADIUS_CONTROL)
                    .fill(t.surface)
                    .hover(t.hover)
                    .no_window_drag()
                    .on_press(move |s: &mut State| s.designs_choose(&id, &name, version))
                    .child(text("Choose").font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink).nowrap())
            })),
        shadow_raised(t),
    )
}

/// One design's frame: header, body and (under the pointer) its controls.
#[allow(clippy::too_many_arguments)]
pub fn frame(s: &State, look: Look, _layer: &mut Layer, design: &Summary, row_of: &Row, placed: &Placed, view: View, hand: bool) -> El {
    let t = look.t;
    let d = &s.designs;
    let key = format!("designs/frame/{}", design.id);
    let shown = match d.shown(design) {
        Some(Ok(shown)) => Some(shown),
        _ => None,
    };
    let version = shown.map_or(d.version_of(design), |x| x.loaded.version);
    let last = shown.map_or(design.version, |x| x.loaded.latest).max(design.version);
    let title = shown.map_or(design.title.clone(), |x| x.loaded.title.clone());
    let sent = d.chosen.as_ref().is_some_and(|(c, v)| *c == design.id && *v == version);
    let active = d.active.as_deref() == Some(design.id.as_str());
    let hovered = d.hovered(&design.id);
    let dim = dimmed(row_of, &design.id, d.chosen.as_ref());
    let width = (placed.body.w * view.scale) as f32;
    let compact = width < 200.0;
    let tight = width < 320.0;
    let live = d.replay.as_ref().is_some_and(|r| r.id == design.id && r.step(d.clock).is_some());
    let border = if live {
        agent_color(look, &d.replay.as_ref().map(|r| r.agent.clone()).unwrap_or_default())
    } else if active {
        t.accent
    } else if sent {
        t.ink
    } else {
        Color::TRANSPARENT
    };
    let (x, y) = view.to_screen(placed.body.x, placed.body.y);
    let label = if d.library_open() { String::new() } else { model::option_label(placed.index) };
    let interactive = shown.is_some_and(|x| x.loaded.interactive) || design.interactive;
    let mut header = row()
        .key(format!("{key}/header"))
        .absolute(0.0, 0.0)
        .w(width)
        .h(board::HEADER as f32)
        .pb(6.0)
        .gap(6.0)
        .items_center()
        .children((!label.is_empty()).then(|| text(label).font(look.ui(weight(TEXT_12, SEMIBOLD))).color(t.ink3).nowrap()))
        .child(
            text(title.clone())
                .font(look.ui(weight(TEXT_12, MEDIUM)))
                .color(if dim { t.ink2 } else { t.ink })
                .truncate()
                .grow(1.0)
                .min_w(0.0)
                .help(title.clone()),
        );
    header = if compact {
        header.children(sent.then(|| icons::glyph(&icons::CHECKMARK_CIRCLE_02, IconSize::S14, t.ink).label("Chosen")))
    } else {
        header.children(chips(look, &key, interactive, active, tight, (version, last), sent))
    };
    let id = design.id.clone();
    let mut frame = el()
        .key(key.clone())
        .role("group")
        .label(title.clone())
        .absolute(x as f32, y as f32 - board::HEADER as f32)
        .w(width)
        .h(board::HEADER as f32 + (placed.body.h * view.scale) as f32)
        .on_hover_change(move |s: &mut State, on: bool, _: &mut Tx| {
            if on {
                s.designs.hover = Some(id.clone());
            } else if s.designs.hover.as_deref() == Some(id.as_str()) {
                s.designs.hover = None;
            }
        })
        .child(header)
        .child(body(s, look, design, placed, view, border, dim && !hovered && !active));
    let deleting = d.deleting.as_ref().is_some_and(|(x, _)| *x == design.id);
    if (hovered || deleting) && !hand && d.pan.is_none() && d.tool != Tool::Comment {
        frame = frame.child(controls(s, look, &key, design, shown, version, sent));
    }
    if let Some(error) = d.frame_errors.get(&design.id) {
        frame = frame.child(
            text(error.clone())
                .key(format!("{key}/error"))
                .role("alert")
                .absolute(8.0, board::HEADER as f32 + (placed.body.h * view.scale) as f32 + 4.0)
                .font(look.ui(weight(TEXT_12, REGULAR)))
                .color(t.red_ink),
        );
    }
    frame
}

/// `cursorAt`: the centre of the last changed layer's box, kept 8 points inside the screen.
fn cursor_at(doc: &DesignDocument, layout: &Layout, changed: &[String]) -> ((f64, f64), Option<crate::logic::design_layout::Bounds>) {
    let found = changed.iter().rev().find_map(|id| doc.nodes.iter().position(|n| &n.id == id).and_then(|i| layout.get(i)));
    match found {
        Some(b) => (((b.x + b.width / 2.0).clamp(8.0, doc.width - 8.0), (b.y + b.height / 2.0).clamp(8.0, doc.height - 8.0)), Some(b)),
        None => (((doc.width - 40.0).min(56.0), (doc.height - 40.0).min(48.0)), None),
    }
}

/// `AgentCursor` at the canvas point `(x, y)`.
pub fn agent_cursor(look: Look, x: f32, y: f32, color: Color, label: &str) -> El {
    let arrow = rune::Shape::new()
        .fill_svg("M1.5 1.5 L16 10.2 L9.4 11.6 L6 18 Z", color)
        .stroke_svg("M1.5 1.5 L16 10.2 L9.4 11.6 L6 18 Z", 1.5, rune::LineCap::Round, rune::color::hex("#ffffff").unwrap_or(color))
        .view_box(18.0, 20.0);
    el().key("designs/agent-cursor").a11y_hidden().absolute(x, y).child(el().size(18.0, 20.0).shape(arrow)).child(with_shadows(
        row().absolute(12.0, 17.0).px(6.0).py(2.0).corners([RADIUS_INLINE, RADIUS_CHIP, RADIUS_CHIP, RADIUS_CHIP]).fill(color).child(
            text(label.to_owned()).font(look.ui(weight(TEXT_11, MEDIUM))).color(rune::color::hex("#ffffff").unwrap_or(color)).nowrap(),
        ),
        shadow_raised(look.t),
    ))
}

/// Above every frame: the pins and the open comment, the area being marked, and the agent's cursor.
pub fn overlays(s: &State, look: Look, layer: &mut Layer, designs: &[Summary], board: &Board, view: View) -> Vec<El> {
    let mut out = Vec::new();
    for placed in &board.frames {
        let Some(design) = designs.iter().find(|x| x.id == placed.id) else { continue };
        let (x, y) = view.to_screen(placed.body.x, placed.body.y);
        let rect = (x as f32, y as f32, (placed.body.w * view.scale) as f32, (placed.body.h * view.scale) as f32);
        out.extend(comments::pins(s, look, layer, design, rect));
        if let Some(replay) = &s.designs.replay
            && replay.id == design.id
            && let Some(index) = replay.step(s.designs.clock)
        {
            let (doc, layout, changed) = &replay.steps[index];
            let ((cx, cy), target) = cursor_at(doc, layout, changed);
            let color = agent_color(look, &replay.agent);
            let k = view.scale;
            if let Some(b) = target {
                out.push(
                    el().key("designs/agent-target")
                        .a11y_hidden()
                        .absolute(rect.0 + (b.x * k) as f32, rect.1 + (b.y * k) as f32)
                        .w((b.width * k) as f32)
                        .h((b.height * k) as f32)
                        .radius(RADIUS_INLINE)
                        .border(1.5, color),
                );
            }
            out.push(agent_cursor(look, rect.0 + (cx * k) as f32, rect.1 + (cy * k) as f32, color, &replay.agent));
        }
    }
    out.extend(comments::open_card(s, look, layer, designs, board, view));
    out
}
