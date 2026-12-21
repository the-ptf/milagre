//! The receiver page (`createSimulatorReceiverHtml`): the device frame letterboxed in the stage with the live screen
//! turned to its orientation, the rail of controls beside it (along the foot when the viewer is 500 or less tall),
//! More's extras, Type and paste, and the toasts on the screen. The picture draws from the viewer's
//! [`rune::Pixels`] or [`rune::NativeSurface`], so a new frame never runs this view.

use rune::{Color, Drag, El, Key, KeyEvent, LiveRegion, Phase, Shadow, SurfaceFit, TextEdit, TextStyle, Tx, col, el, row, text};

use super::geometry::{Geometry, STAGE_INSET, bezel_and_radius, corner_share, geometry, hidden, point};
use super::types::{Input, TouchPhase};
use super::typing::{self, TEXT_LIMIT};
use super::viewer::{self, Viewer};
use crate::app::State;
use crate::icons;
use crate::theme::Look;
use crate::theme::colors::color;
use crate::theme::elevation::{shadow_raised, with_shadows};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::field::entry;
use crate::ui::slider::{Range, range_slider};

/// The stage's key: it takes focus to send keys.
pub const STAGE: &str = "simulator/stage";
const BUTTON: f32 = 35.0;
const GLYPH: f32 = 17.0;

fn body(look: Look) -> TextStyle {
    look.ui(weight(TEXT_12, REGULAR))
}

fn touch(s: &mut State, drag: &mut Drag, tx: &mut Tx) {
    let [width, height] = s.simulator.stage;
    if s.simulator.comments.covers() {
        return;
    }
    let Some(v) = s.simulator.viewer.as_mut() else { return };
    if drag.phase == Phase::Down && typing::status(v).is_some_and(|status| status.keyboard) {
        tx.focus(STAGE, false);
    }
    let Some(g) = geometry(v.capture(), width, height, STAGE_INSET) else { return };
    let (phase, at) = match drag.phase {
        Phase::Down => {
            if !v.controls() || v.touching.is_some() {
                return;
            }
            let radius = g.width.min(g.height) * corner_share(&v.device);
            let Some(at) = point(drag.x, drag.y, &g, false, radius) else { return };
            (TouchPhase::Begin, at)
        }
        Phase::Move if !drag.cancelled() => {
            if v.touching.is_none() {
                return;
            }
            let Some(at) = point(drag.x, drag.y, &g, true, 0.0) else { return };
            (TouchPhase::Move, at)
        }
        Phase::Move | Phase::Up => {
            let Some(at) = v.touching else { return };
            (TouchPhase::End, at)
        }
    };
    v.touching = (phase != TouchPhase::End).then_some(at);
    viewer::push(s, Input::Touch { phase, points: vec![at] });
}

fn code(tx: &Tx) -> String {
    tx.physical_key().map(|key| format!("{key:?}")).unwrap_or_default()
}

fn key_down(s: &mut State, key: &KeyEvent, tx: &mut Tx) -> bool {
    let (code, repeat) = (code(tx), tx.key_repeat());
    typing::key_down(s, key, &code, repeat, tx)
}

fn key_up(s: &mut State, _: &KeyEvent, tx: &mut Tx) -> bool {
    typing::key_up(s, &code(tx))
}

fn escape(s: &mut State, key: &KeyEvent, _: &mut Tx) -> bool {
    if key.key != Key::Escape {
        return false;
    }
    if !s.sim_comments_escape() {
        typing::escape(s);
    }
    true
}

fn shadow(x: f32, y: f32, blur: f32, spread: f32, color: Color, inset: bool) -> Shadow {
    Shadow { x, y, blur, spread, color, inset }
}

/// `#device::before` and `::after`: the side buttons, along the top and bottom edges when the device lies sideways.
fn side_buttons(width: f32, height: f32, sideways: bool) -> [El; 2] {
    let button = |x: f32, y: f32, w: f32, h: f32| el().absolute(x, y).size(w, h).radius(2.0).fill(color("#666b72"));
    if sideways {
        [button(width * 0.24, -2.0, width * 0.12, 3.0), button(width * 0.29, height - 1.0, width * 0.15, 3.0)]
    } else {
        [button(-2.0, height * 0.24, 3.0, height * 0.12), button(width - 1.0, height * 0.29, 3.0, height * 0.15)]
    }
}

fn media(v: &Viewer, g: &Geometry) -> El {
    let picture = el()
        .key("simulator/media")
        .absolute((g.width - g.raw_width) / 2.0, (g.height - g.raw_height) / 2.0)
        .size(g.raw_width, g.raw_height)
        .rotate((g.rotation as f32).to_radians());
    if v.decoding {
        picture.native_surface(&v.screen.surface, SurfaceFit::Fit)
    } else {
        picture.pixels_fit(&v.screen.pixels, SurfaceFit::Fit)
    }
}

fn device(look: Look, v: &Viewer, g: &Geometry) -> El {
    let (bezel, radius) = bezel_and_radius(g, &v.device);
    let (width, height) = (g.width + bezel * 2.0, g.height + bezel * 2.0);
    let waiting = (!v.frames && v.active).then(|| {
        col()
            .absolute(0.0, 0.0)
            .size(g.width, g.height)
            .padding(24.0)
            .center()
            .child(text("Connecting...").font(body(look)).color(color("#9199a4")).align(rune::Align::Center).wrap())
    });
    let screen = el()
        .key("simulator/screen")
        .absolute(bezel, bezel)
        .size(g.width, g.height)
        .radius(radius)
        .fill(color("#08090b"))
        .clip_rounded(radius)
        .children(v.frames.then(|| media(v, g)))
        .children(waiting);
    el().key("simulator/device")
        .absolute(g.left - bezel, g.top - bezel)
        .size(width, height)
        .radius(radius + bezel)
        .fill(color("#060709"))
        .box_shadow(shadow(0.0, 0.0, 0.0, 1.0, color("#6c7178"), true))
        .box_shadow(shadow(0.0, 0.0, 0.0, 3.0, color("#30343a"), true))
        .box_shadow(shadow(0.0, 0.0, 0.0, 1.0, Color::BLACK, false))
        .box_shadow(shadow(0.0, 4.0, 20.0, 0.0, Color::BLACK.alpha(0x22 as f32 / 255.0), false))
        .children(side_buttons(width, height, g.width > g.height))
        .child(screen)
}

/// `#failure`: the one Reconnect over a screen that lost its connection, with the reason for assistive technology.
fn failure(look: Look, v: &Viewer, [width, height]: [f32; 2]) -> Option<El> {
    let t = look.t;
    let message = v.failure.as_ref().filter(|_| !v.active)?;
    let enabled = !(v.active && (!v.frames || v.rotating.is_some()));
    let button = row()
        .key("simulator/retry")
        .h(36.0)
        .pl(12.0)
        .pr(16.0)
        .gap(6.0)
        .items_center()
        .radius(18.0)
        .border(1.0, t.line)
        .fill(t.surface)
        .no_window_drag()
        .role("button")
        .label("Reconnect")
        .help(message.clone())
        .child(rune::icon(&icons::UI_SIM_RETRY, GLYPH).color(t.ink))
        .child(text("Reconnect").font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).nowrap());
    let button = if enabled { button.hover(t.hover).focusable(true).on_press(viewer::retry) } else { button.disabled(true).opacity(0.3) };
    let reason = el().key("simulator/failure").absolute(0.0, 0.0).size(1.0, 1.0).role("alert").label(message.clone());
    Some(col().absolute(0.0, 0.0).size(width, height).center().child(with_shadows(button, shadow_raised(t))).child(reason))
}

/// `#toast`: a pill at the foot of the stage.
fn notice(look: Look, v: &Viewer, [width, height]: [f32; 2]) -> Option<El> {
    let t = look.t;
    let (toast, _) = v.typing.toast.as_ref()?;
    let (words, fill, ink) = (toast.clone(), t.ink, t.surface);
    let pill = row()
        .key("simulator/notice")
        .max_w((width - 24.0).max(0.0))
        .h(22.0)
        .px(10.0)
        .items_center()
        .radius(11.0)
        .fill(fill)
        .child(text(words).font(TextStyle { line_height: 18.0, ..look.ui(weight(TEXT_11, REGULAR)) }).color(ink).truncate().min_w(0.0));
    Some(row().absolute(0.0, height - 24.0).w(width).justify_center().child(pill))
}

fn stage(s: &State, look: Look, v: &Viewer) -> El {
    let size = s.simulator.stage;
    let mut stage = el()
        .key(STAGE)
        .grow(1.0)
        .min_w(0.0)
        .min_h(0.0)
        .clip_rounded(0.0)
        .role("group")
        .label("Simulator screen. Select it to type into the simulator.")
        .focusable(true)
        .no_window_drag()
        .on_layout(|s: &mut State, rect: [f32; 4]| {
            if s.simulator.stage != [rect[2], rect[3]] {
                s.simulator.stage = [rect[2], rect[3]];
            }
        })
        .on_drag(touch)
        .on_key(key_down)
        .on_key_up(key_up)
        .on_focus_change(|s: &mut State, focused: bool, _: &mut Tx| typing::focus_changed(s, focused));
    stage = stage.w_full();
    if let Some(g) = geometry(v.capture(), size[0], size[1], STAGE_INSET) {
        stage = stage.child(device(look, v, &g)).children(super::comments::view::overlay(s, look, &g, size));
    }
    stage.children(failure(look, v, size)).children(notice(look, v, size))
}

/// A receiver button: 35 round, `ink2`, `ink` on hover, 30% when disabled; `active` shows it pressed in the accent.
fn round_button(look: Look, key: &str, glyph: &'static rune::Icon, label: &str, help: &str, active: bool, enabled: bool) -> El {
    let t = look.t;
    let mut button = row()
        .key(key.to_owned())
        .size(BUTTON, BUTTON)
        .center()
        .radius(BUTTON / 2.0)
        .no_window_drag()
        .role("button")
        .label(label.to_owned())
        .help(help.to_owned());
    let icon = rune::icon(glyph, GLYPH);
    if active {
        button = button.fill(t.hover).child(icon.color(t.accent));
    } else if enabled {
        button = button.hover(t.hover).hover_group_pointer().child(icon.color(t.ink2).group_color(t.ink));
    } else {
        button = button.child(icon.color(t.ink2));
    }
    if enabled { button.focusable(true) } else { button.disabled(true).opacity(0.3) }
}

fn rail(look: Look, v: &Viewer) -> El {
    let t = look.t;
    let hide = hidden(&v.device, v.status.as_ref());
    let controls = v.controls();
    let keyboard = typing::status(v).is_some_and(|status| status.keyboard);
    let ready = v.ready();
    let controlling = v.status.as_ref().is_some_and(|status| status.controlling);
    let mut buttons = Vec::new();
    if !hide.home {
        buttons.push(
            round_button(look, "simulator/home", &icons::UI_SIM_HOME, "Home", "Home", false, controls)
                .on_press(|s: &mut State| viewer::push(s, Input::Home)),
        );
    }
    if !hide.back {
        buttons.push(
            round_button(look, "simulator/back-button", &icons::UI_SIM_BACK, "Back", "Back", false, controls)
                .on_press(|s: &mut State| viewer::push(s, Input::Back)),
        );
    }
    if !hide.rotate {
        buttons.push(
            round_button(look, "simulator/rotate", &icons::UI_SIM_ROTATE, "Rotate", "Rotate", false, controls).on_press(viewer::rotate),
        );
    }
    if keyboard {
        let open = v.typing.open;
        buttons.push(
            round_button(look, "simulator/keyboard", &icons::UI_SIM_KEYBOARD, "Type and paste", "Type and paste", open, true)
                .expanded(open)
                .on_press_tx(typing::toggle),
        );
    }
    buttons.push(
        round_button(look, "simulator/more", &icons::UI_SIM_MORE, "More simulator controls", "More controls", v.extras, true)
            .expanded(v.extras)
            .on_press(viewer::toggle_extras),
    );
    if ready && !controlling {
        let enabled = !v.claiming;
        buttons.push(
            round_button(look, "simulator/control", &icons::UI_SIM_CONTROL, "Take control", "Take control", false, enabled)
                .on_press(|s: &mut State| viewer::claim(s, true)),
        );
    }
    let nav = row()
        .key("simulator/nav")
        .role("navigation")
        .label("General controls")
        .gap(3.0)
        .py(3.0)
        .px(5.0)
        .items_center()
        .justify_center()
        .radius(999.0)
        .border(1.0, t.line)
        .fill(t.hover.mix(t.surface, 0.5))
        .children(buttons);
    let controls = row().key("simulator/controls").flex_wrap().gap(8.0).items_center().justify_center().child(nav).children(poses(look, v));
    col()
        .key("simulator/rail")
        .role("complementary")
        .label("Simulator controls")
        .w_full()
        .gap(8.0)
        .px(12.0)
        .pt(4.0)
        .pb(12.0)
        .items_center()
        .child(controls)
        .children(hinge_slider(look, v))
}

const POSES: [(&str, &str); 5] = [("closed", "Closed"), ("book", "Book"), ("open", "Open"), ("laptop", "Laptop"), ("tent", "Tent")];

/// `#duo`: a Duo's pose buttons.
fn poses(look: Look, v: &Viewer) -> Option<El> {
    let t = look.t;
    let status = v.status.as_ref().filter(|status| status.supports_hinge)?;
    let enabled = v.controls();
    let buttons = POSES.map(|(pose, label)| {
        let pressed = status.hinge_pose.as_deref() == Some(pose);
        let button = row()
            .key(format!("simulator/pose/{pose}"))
            .h(29.0)
            .px(10.0)
            .items_center()
            .radius(999.0)
            .no_window_drag()
            .role("button")
            .label(label)
            .help(label)
            .checked(pressed)
            .child(text(label).font(body(look)).color(if pressed { t.accent } else { t.ink2 }).nowrap());
        let button = if pressed { button.fill(t.hover) } else { button };
        if enabled {
            button.hover(t.hover).focusable(true).on_press(move |s: &mut State| viewer::pose(s, pose))
        } else {
            button.disabled(true).opacity(0.3)
        }
    });
    Some(
        row()
            .key("simulator/duo")
            .role("group")
            .label("Duo pose")
            .gap(3.0)
            .py(3.0)
            .px(5.0)
            .items_center()
            .radius(999.0)
            .border(1.0, t.line)
            .fill(t.hover.mix(t.surface, 0.5))
            .children(buttons),
    )
}

/// `#hinge`: the Duo's hinge angle as a slider with its value.
fn hinge_slider(look: Look, v: &Viewer) -> Option<El> {
    let t = look.t;
    let status = v.status.as_ref().filter(|status| status.supports_hinge)?;
    let shown = v.hinge_draft.map(|(angle, _)| angle).or(status.hinge_angle);
    let range = Range { value: shown.unwrap_or(180.0), min: 0.0, max: 180.0, step: 1.0 };
    let dragging = v.hinge_draft.is_some_and(|(_, sent)| !sent);
    let slider = range_slider(
        look,
        "simulator/hinge",
        "Hinge angle in degrees",
        range,
        dragging,
        220.0,
        |s: &mut State, angle, held, _: &mut Tx| viewer::hinge(s, angle, held),
    );
    let slider = if v.controls() { slider } else { slider.disabled(true).opacity(0.4) };
    let value = shown.map_or_else(|| "–".to_owned(), |angle| format!("{}°", angle.round()));
    Some(
        row()
            .key("simulator/hinge-row")
            .gap(12.0)
            .py(4.0)
            .pl(14.0)
            .pr(14.0)
            .items_center()
            .radius(999.0)
            .border(1.0, t.line)
            .fill(t.hover.mix(t.surface, 0.5))
            .child(slider)
            .child(text(value).font(body(look)).color(t.ink2).nowrap().min_w(32.0)),
    )
}

/// `#extras button` and `#typing .extra-actions button`: a bordered text button, 35 high.
fn text_button(look: Look, key: &str, label: &str, glyph: Option<&'static rune::Icon>, enabled: bool) -> El {
    let t = look.t;
    let button = row()
        .key(key.to_owned())
        .min_h(BUTTON)
        .px(10.0)
        .gap(8.0)
        .items_center()
        .justify_center()
        .radius(9.0)
        .border(1.0, t.line)
        .no_window_drag()
        .role("button")
        .label(label.to_owned())
        .children(glyph.map(|glyph| rune::icon(glyph, GLYPH).color(t.ink)))
        .child(text(label.to_owned()).font(body(look)).color(t.ink).nowrap());
    if enabled { button.hover(t.hover).focusable(true) } else { button.disabled(true).opacity(0.3) }
}

fn extras(look: Look, v: &Viewer) -> El {
    let t = look.t;
    let mut actions = row().w_full().gap(8.0).justify_center().flex_wrap();
    if v.active {
        let enabled = v.frames && v.rotating.is_none();
        let button = text_button(look, "simulator/reconnect", "Reconnect", Some(&icons::UI_SIM_RETRY), enabled);
        actions = actions.child(if enabled { button.on_press(viewer::retry) } else { button });
    }
    if !hidden(&v.device, v.status.as_ref()).repair {
        let words = if v.repairing {
            "Restarting..."
        } else if v.confirm_repair.is_some() {
            "Restart"
        } else {
            "Reset input"
        };
        let enabled = v.controls() && !v.repairing;
        let button = text_button(look, "simulator/repair", words, None, enabled);
        actions = actions.child(if enabled { button.on_press(viewer::repair) } else { button });
    }
    let warning = v.confirm_repair.is_some() || v.repairing;
    let blocked = (v.input_hint() || warning).then(|| {
        let words = if warning { viewer::RESET_WARNING } else { viewer::BLOCKED_HINT };
        row()
            .key("simulator/blocked")
            .w_full()
            .pb(10.0)
            .justify_center()
            .child(text(words).font(TextStyle { line_height: 17.0, ..body(look) }).color(t.ink2).align(rune::Align::Center).wrap())
    });
    col()
        .key("simulator/extras")
        .role("region")
        .label("Additional simulator controls")
        .w_full()
        .px(16.0)
        .pt(8.0)
        .pb(12.0)
        .border_sides([1.0, 0.0, 0.0, 0.0], t.line)
        .child(actions)
        .children(blocked)
}

fn draft(s: &mut State) -> &mut TextEdit {
    match &mut *s.simulator {
        super::SimulatorState { viewer: Some(v), .. } => &mut v.typing.draft,
        super::SimulatorState { spare, .. } => spare,
    }
}

fn typing_section(look: Look, v: &Viewer) -> El {
    let t = look.t;
    let can = typing::typable(v);
    let idle = can && !v.typing.texting;
    let input = entry(look, &v.typing.draft, look.ui(weight(TEXT_13, REGULAR)), "Type text to send")
        .key("simulator/type-text")
        .label("Text to type into the simulator")
        .max_len(TEXT_LIMIT)
        .read_only(!can)
        .on_edit(draft)
        .on_submit(|s: &mut State, _: &mut Tx| typing::submit(s))
        .w_full();
    let field = col()
        .key("simulator/type-text-box")
        .grow(1.0)
        .min_w(0.0)
        .min_h(BUTTON)
        .max_h(96.0)
        .px(10.0)
        .py(7.0)
        .justify_center()
        .radius(9.0)
        .border(1.0, t.line)
        .fill(t.surface)
        .child(input);
    let send = {
        let enabled = idle && !v.typing.draft.text.is_empty();
        let button = row()
            .key("simulator/type-send")
            .size(BUTTON, BUTTON)
            .center()
            .radius(BUTTON / 2.0)
            .no_window_drag()
            .role("button")
            .label("Send text")
            .help("Send text")
            .child(rune::icon(&icons::UI_SIM_SEND, GLYPH).color(if idle { t.accent } else { t.ink2 }));
        if enabled {
            button.hover(t.hover).focusable(true).on_press(typing::submit)
        } else {
            button.disabled(true).opacity(if idle { 1.0 } else { 0.3 })
        }
    };
    let paste = text_button(look, "simulator/paste", "Paste clipboard", None, idle);
    let paste = if idle { paste.on_press_tx(typing::paste_clipboard) } else { paste };
    let copy = typing::status(v).filter(|status| status.copy).map(|_| {
        let button = text_button(look, "simulator/copy", "Copy from simulator", None, idle);
        if idle { button.on_press(|s: &mut State| typing::copy(s, false)) } else { button }
    });
    let note = typing::section_note(v);
    col()
        .key("simulator/typing")
        .role("region")
        .label("Type into the simulator")
        .w_full()
        .gap(8.0)
        .px(16.0)
        .pt(8.0)
        .pb(12.0)
        .border_sides([1.0, 0.0, 0.0, 0.0], t.line)
        .child(row().w_full().gap(8.0).items_end().child(field).child(send))
        .child(row().w_full().gap(8.0).justify_center().flex_wrap().child(paste).children(copy))
        .children((!note.is_empty()).then(|| {
            text(note)
                .key("simulator/typing-note")
                .role("status")
                .live_region(LiveRegion::Polite)
                .font(TextStyle { line_height: 17.0, ..body(look) })
                .color(t.ink2)
                .align(rune::Align::Center)
                .wrap()
                .w_full()
        }))
}

/// The viewer under the docked header: the stage and its rail, then the extras and Type and paste when open.
pub fn viewer(s: &State, look: Look) -> El {
    let t = look.t;
    let Some(v) = s.simulator.viewer.as_ref() else { return el().key("simulator/viewer") };
    let viewport = col().key("simulator/viewport").w_full().h_full().min_h(0.0).child(stage(s, look, v).grow(1.0)).child(rail(look, v));
    let area = col().key("simulator/area").w_full().grow(1.0).min_h(0.0).child(viewport).on_layout(|s: &mut State, rect: [f32; 4]| {
        if s.simulator.area != rect[3] {
            s.simulator.area = rect[3];
        }
    });
    col()
        .key("simulator/viewer")
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .fill(t.surface)
        .on_key(escape)
        .child(area)
        .children(v.extras.then(|| extras(look, v)))
        .children(v.typing.open.then(|| typing_section(look, v)))
        .child(
            el().key("simulator/message")
                .absolute(0.0, 0.0)
                .size(1.0, 1.0)
                .role("status")
                .label(v.message().to_owned())
                .live_region(LiveRegion::Polite),
        )
}
