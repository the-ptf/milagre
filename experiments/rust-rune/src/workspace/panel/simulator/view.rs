//! What `SimulatorTrack.tsx` draws around the receiver: the popover listing the Chat's devices (Attach simulator,
//! the cabled iPhones and Simlock's pool), the docked card's header with the connection and focus mode, and the card
//! filling the window in focus mode.

use rune::{El, HasPopup, Key, KeyEvent, Tx, col, el, row, text};
use rune_kit::scrim_tx;
use rune_kit::{Placement, popover};

use super::types::{Device, Kind, Platform, SimlockModel};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::settings::devices::model::this_computer;
use crate::theme::Look;
use crate::theme::elevation::{shadow_raised, with_shadows};
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CHIP, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::button::{IconButton, IconSide, Toggle};
use crate::ui::motion::Press;
use crate::ui::overlay::{Layer, overlay_kit};
use crate::workspace::{CHROME_HEIGHT, GUTTER};

/// The Simulators pill over the composer, which the popover hangs from.
pub const PILL: &str = "pills/simulators";
const POPOVER_WIDTH: f32 = 390.0;
const POPOVER_HEIGHT: f32 = 650.0;
const POPOVER_GAP: f32 = 8.0;

/// `KIND_ICONS`.
pub fn kind_icon(kind: Kind) -> &'static rune::Icon {
    match kind {
        Kind::IPhone => &icons::SMARTPHONE,
        Kind::IPad => &icons::TABLET_01,
        Kind::Watch => &icons::SMART_WATCH_01,
        Kind::Tv => &icons::TV_01,
        Kind::Vision => &icons::VR_GLASSES,
        Kind::Android => &icons::ANDROID,
    }
}

fn model_icon(model: &SimlockModel) -> &'static rune::Icon {
    if model.tablet {
        &icons::TABLET_01
    } else if model.platform == Platform::Android {
        &icons::ANDROID
    } else {
        &icons::SMARTPHONE
    }
}

fn font(look: Look, style: rune::TextStyle) -> rune::TextStyle {
    look.ui(weight(style, REGULAR))
}

/// The pill: "Simulators N" while the Chat has a device attached.
pub fn pill(s: &State, base: El) -> Option<El> {
    if !s.simulator.offered() {
        return None;
    }
    let n = s.simulator.attached();
    Some(
        base.label(format!("Simulators, {n} attached to this Chat"))
            .help("Simulators attached to this Chat")
            .has_popup(HasPopup::Dialog)
            .expanded(s.simulator.opened)
            .on_press(super::toggle),
    )
}

/// The pill's label.
pub fn pill_label(s: &State) -> String {
    format!("Simulators {}", s.simulator.attached())
}

fn list_header(look: Look) -> El {
    let t = look.t;
    let lead = IconButton::new("simulator/back", &icons::ARROW_LEFT_01, "Back to devices")
        .size(IconSide::S24)
        .on_press(|s: &mut State, _| super::set_attaching(s, false))
        .build(look);
    let (title, subtitle) = ("Attach simulator", format!("Other devices on {}", this_computer()));
    row()
        .key("simulator/list-header")
        .w_full()
        .px(12.0)
        .py(8.0)
        .gap(8.0)
        .items_center()
        .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
        .child(lead)
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .child(text(title).font(font(look, TEXT_13)).color(t.ink).truncate())
                .child(text(subtitle).font(font(look, TEXT_11)).color(t.ink3).truncate()),
        )
        .child(close_button(look, IconSide::S24))
}

fn close_button(look: Look, size: IconSide) -> El {
    IconButton::new("simulator/close", &icons::CANCEL_01, "Close simulator")
        .size(size)
        .on_press(|s: &mut State, _| super::close(s))
        .build(look)
}

fn empty(look: Look, title: String) -> El {
    text(title).font(font(look, TEXT_12)).color(look.t.ink3).align(rune::Align::Center).wrap().w_full().px(12.0).py(24.0)
}

fn device_row(s: &State, look: Look, device: &Device) -> El {
    let t = look.t;
    let attaching = s.simulator.attaching;
    let running = attaching || s.simulator.list.running(&device.id);
    let busy = s.simulator.busy;
    let trailing = if running { device.runtime_label() } else { "Stopped".to_owned() };
    let picked = device.clone();
    let mut pick = row()
        .key(format!("simulator/device/{}", device.id))
        .h(32.0)
        .grow(1.0)
        .min_w(0.0)
        .px(12.0)
        .gap(8.0)
        .items_center()
        .radius(RADIUS_CONTROL)
        .no_window_drag()
        .role("button")
        .label(device.name.clone())
        .child(icons::glyph(kind_icon(device.kind()), IconSize::S16, t.ink))
        .child(text(device.name.clone()).font(font(look, TEXT_13)).color(t.ink).truncate().grow(1.0).min_w(0.0))
        .child(text(trailing).font(font(look, TEXT_11)).color(t.ink3).nowrap());
    pick = if busy || !running {
        pick.disabled(true).opacity(0.6)
    } else {
        pick.hover(t.hover2).press_now(t.hover2).focusable(true).on_press(move |s: &mut State| super::pick(s, picked.clone()))
    };
    let detach = (!attaching).then(|| {
        let leased = device.leased();
        let (label, tip) = if leased {
            (format!("Return {} to the Simlock pool", device.name), "Return to the Simlock pool")
        } else {
            (format!("Detach {} from Chat", device.name), "Detach from Chat")
        };
        let target = device.clone();
        let button = row()
            .key(format!("simulator/detach/{}", device.id))
            .size(30.0, 30.0)
            .center()
            .radius(RADIUS_CONTROL)
            .no_window_drag()
            .role("button")
            .label(label)
            .help(tip)
            .child(icons::glyph(&icons::CANCEL_01, IconSize::S14, t.ink3));
        if busy {
            button.disabled(true)
        } else {
            button.hover(t.hover).focusable(true).on_press(move |s: &mut State| {
                if leased {
                    super::release(s, target.clone());
                } else {
                    super::mutate(s, false, target.clone());
                }
            })
        }
    });
    row().w_full().items_center().child(pick).children(detach)
}

fn section(look: Look, key: &str, label: &str, rows: Vec<El>) -> El {
    let t = look.t;
    col()
        .key(key.to_owned())
        .w_full()
        .mt(4.0)
        .pt(4.0)
        .border_sides([1.0, 0.0, 0.0, 0.0], t.line)
        .child(text(label.to_owned()).font(font(look, TEXT_11)).color(t.ink3).px(12.0).pt(8.0).pb(4.0))
        .children(rows)
}

fn model_row(s: &State, look: Look, model: &SimlockModel) -> El {
    let t = look.t;
    let leasing = model.clone();
    let base = row()
        .key(format!("simulator/simlock/{}", model.id()))
        .w_full()
        .px(12.0)
        .py(8.0)
        .gap(8.0)
        .items_center()
        .radius(RADIUS_CONTROL)
        .no_window_drag()
        .role("button")
        .label(model.model.clone())
        .child(icons::glyph(model_icon(model), IconSize::S16, t.ink))
        .child(text(model.model.clone()).font(font(look, TEXT_13)).color(t.ink).truncate().grow(1.0).min_w(0.0))
        .child(text(format!("{} {}", model.platform.label(), model.version)).font(font(look, TEXT_11)).color(t.ink3).nowrap());
    if s.simulator.busy {
        base.disabled(true).opacity(0.5)
    } else {
        base.hover(t.hover).focusable(true).on_press(move |s: &mut State| super::lease(s, leasing.clone()))
    }
}

fn pool(s: &State, look: Look) -> Option<El> {
    let t = look.t;
    let pool = s.simulator.pool.as_ref().filter(|_| s.simulator.attaching)?;
    let mut rows = Vec::new();
    if let Some(error) = &pool.error {
        rows.push(text(error.clone()).font(font(look, TEXT_13)).color(t.red_ink).wrap().px(12.0).py(8.0).role("alert"));
    }
    if s.simulator.leasing.is_some() {
        let note = "Leasing... Simlock boots the device and may queue behind other agents.";
        rows.push(text(note).font(font(look, TEXT_13)).color(t.ink2).wrap().px(12.0).py(8.0).role("status"));
    }
    rows.extend(pool.models.iter().map(|model| model_row(s, look, model)));
    Some(section(look, "simulator/simlock", "Lease from Simlock: a fresh device of its own, returned wiped", rows))
}

fn list_body(s: &State, look: Look) -> El {
    let t = look.t;
    let sim = &s.simulator;
    let mut body = col().key("simulator/list").w_full().padding(4.0);
    if sim.loading {
        body = body.child(empty(look, "Finding running simulators…".to_owned()));
    }
    if let Some(error) = &sim.list.error {
        body = body.child(text(error.clone()).font(font(look, TEXT_12)).color(t.red_ink).wrap().w_full().padding(12.0).role("alert"));
    }
    let shown = if sim.attaching { &sim.list.available } else { &sim.list.attached };
    if !sim.loading && sim.list.error.is_none() && shown.is_empty() {
        let title = if sim.attaching {
            format!("No other devices are running on {}", this_computer())
        } else {
            "No simulators attached to this Chat".to_owned()
        };
        body = body.child(empty(look, title));
    }
    body = body.children(shown.iter().filter(|device| !sim.attaching || !device.cabled()).map(|device| device_row(s, look, device)));
    let cabled: Vec<El> = sim.list.available.iter().filter(|device| device.cabled()).map(|device| device_row(s, look, device)).collect();
    if sim.attaching && !cabled.is_empty() {
        body = body.child(section(look, "simulator/cabled", "iPhones on a cable, through Baguette", cabled));
    }
    if !sim.attaching {
        body = body.child(
            row()
                .key("simulator/attach")
                .w_full()
                .h(32.0)
                .px(12.0)
                .items_center()
                .radius(RADIUS_CONTROL)
                .hover(t.hover2)
                .press_now(t.hover2)
                .no_window_drag()
                .role("button")
                .label("Attach simulator")
                .focusable(true)
                .on_press(|s: &mut State| super::set_attaching(s, true))
                .child(text("Attach simulator").font(font(look, TEXT_13)).color(t.ink2)),
        );
    }
    body.children(pool(s, look))
}

/// The popover over the pill: the attached devices, or the others to attach. A device chosen docks beside the Chat.
pub fn overlays(s: &State, look: Look, layer: &mut Layer) {
    if s.simulator.picker && s.simulator.docked() {
        picker(s, look, layer);
    }
    if !s.simulator.opened || s.simulator.docked() {
        return;
    }
    let t = look.t;
    layer.push(scrim_tx("simulator/scrim", |s: &mut State, _: &mut Tx| super::close(s)));
    let surface = col()
        .key("simulator/popover")
        .role("dialog")
        .label("Simulator")
        .w(POPOVER_WIDTH)
        .max_h(POPOVER_HEIGHT)
        .fill(t.surface)
        .radius(RADIUS_CARD)
        .clip_rounded(RADIUS_CARD)
        .on_escape(|s: &mut State, _: &mut Tx| super::close(s))
        .focus_return(PILL)
        .children(s.simulator.attaching.then(|| list_header(look)))
        .child(
            col()
                .key("simulator/list-scroll")
                .w_full()
                .min_h(0.0)
                .max_h(POPOVER_HEIGHT)
                .scroll(rune::ScrollSpec::default())
                .child(list_body(s, look)),
        );
    layer.push(popover::anchored(&overlay_kit(look), with_shadows(surface, shadow_raised(t)), PILL, Placement::TopEnd, POPOVER_GAP));
}

fn docked_header(s: &State, look: Look, device: &Device) -> El {
    let t = look.t;
    let leased = if device.leased() { " · Leased from Simlock" } else { "" };
    let name = row()
        .key("simulator/choose")
        .ml(-4.0)
        .px(4.0)
        .gap(4.0)
        .items_center()
        .min_w(0.0)
        .radius(RADIUS_CHIP)
        .hover(t.hover)
        .no_window_drag()
        .role("button")
        .label(format!("{}, choose simulator", device.name))
        .has_popup(HasPopup::Menu)
        .expanded(s.simulator.picker)
        .focusable(true)
        .on_press(|s: &mut State| s.simulator.picker = !s.simulator.picker)
        .child(text(device.name.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).truncate().min_w(0.0))
        .child(icons::glyph(&icons::ARROW_DOWN_01, IconSize::S14, t.ink3));
    let runtime = row()
        .mt(4.0)
        .gap(4.0)
        .items_center()
        .child(icons::glyph(kind_icon(device.kind()), IconSize::S12, t.ink3))
        .child(text(format!("{}{leased}", device.runtime_label())).font(font(look, TEXT_11)).color(t.ink3).truncate().min_w(0.0));
    let focused = s.simulator.focused;
    let focus = IconButton::new(
        "simulator/focus",
        if focused { &icons::ARROW_SHRINK_01 } else { &icons::ARROW_EXPAND_01 },
        if focused { "Exit full window" } else { "Fill the window" },
    )
    .size(IconSide::S32)
    .toggle(if focused { Toggle::On } else { Toggle::Off })
    .shortcut(crate::workspace::shortcut(s, crate::platform::commands::Command::FocusSimulator))
    .on_press(|s: &mut State, _| super::toggle_focus(s))
    .build(look);
    row()
        .key("simulator/header")
        .w_full()
        .px(16.0)
        .pt(16.0)
        .pb(4.0)
        .gap(12.0)
        .items_center()
        .child(col().grow(1.0).min_w(0.0).items_start().child(name).child(runtime))
        .children(super::comments::view::controls(s, look))
        .child(focus)
        .child(close_button(look, IconSide::S32))
}

/// The docked card's header and body: the chosen device's header over its live screen.
pub fn content(s: &State, look: Look) -> (Option<El>, El) {
    let Some(device) = s.simulator.selected.as_ref() else { return (None, el()) };
    (Some(docked_header(s, look, device)), super::stage::viewer(s, look))
}

/// Focus mode: the card filling the window under the strip, inset like the sidebar's, above the other panels.
pub fn focus_card(s: &State, look: Look) -> Option<El> {
    if !s.simulator.docked() || !s.simulator.focused {
        return None;
    }
    let t = look.t;
    let (header, body) = content(s, look);
    let width = (s.window()[0] - GUTTER * 2.0).max(0.0);
    let height = (s.window()[1] - CHROME_HEIGHT - GUTTER).max(0.0);
    let card = col()
        .key("simulator/focus-card")
        .role("dialog")
        .label("Simulator")
        .absolute(GUTTER, CHROME_HEIGHT)
        .size(width, height)
        .fill(t.surface)
        .radius(RADIUS_CARD)
        .clip_rounded(RADIUS_CARD)
        .children(header)
        .child(col().w_full().grow(1.0).min_h(0.0).child(body));
    Some(with_shadows(card, shadow_raised(t)))
}

/// Escape before anything focused hears it (`useSimulatorFocus`'s capture listener): leaves focus mode.
pub fn capture(s: &mut State, key: &KeyEvent, _: &mut Tx) -> bool {
    if key.key != Key::Escape || !s.simulator.focused {
        return false;
    }
    super::toggle_focus(s);
    true
}

/// Escape outside the viewer: leaves focus mode, or closes the popover.
pub fn escape(s: &mut State, key: &KeyEvent) -> bool {
    if key.key != Key::Escape {
        return false;
    }
    if s.simulator.focused {
        super::toggle_focus(s);
        return true;
    }
    if s.simulator.opened && !s.simulator.docked() {
        super::close(s);
        return true;
    }
    false
}

#[allow(clippy::too_many_arguments)]
fn picker_row(
    look: Look,
    key: String,
    label: String,
    lead: Option<El>,
    trailing: Option<String>,
    enabled: bool,
    press: impl Fn(&mut State) + 'static,
) -> El {
    let t = look.t;
    let base = row()
        .key(key)
        .w_full()
        .h(32.0)
        .px(12.0)
        .gap(8.0)
        .items_center()
        .radius(RADIUS_CONTROL)
        .no_window_drag()
        .role("menuitem")
        .label(label.clone())
        .children(lead)
        .child(text(label).font(font(look, TEXT_13)).color(t.ink).truncate().grow(1.0).min_w(0.0))
        .children(trailing.map(|words| text(words).font(font(look, TEXT_11)).color(t.ink3).nowrap()));
    if enabled { base.hover(t.hover2).press_now(t.hover2).focusable(true).on_press(press) } else { base.disabled(true).opacity(0.6) }
}

/// `DevicePicker`: the attached devices (the chosen one checked, a stopped one disabled), All simulators and Attach
/// simulator.
fn picker(s: &State, look: Look, layer: &mut Layer) {
    let t = look.t;
    let selected = s.simulator.selected.as_ref().map(|device| device.id.clone());
    let mut menu = col().key("simulator/picker").role("menu").label("Choose simulator").w(260.0).padding(4.0);
    for device in &s.simulator.list.attached {
        let live = s.simulator.list.running(&device.id);
        let checked = selected.as_deref() == Some(device.id.as_str());
        let lead = row().size(16.0, 16.0).center().child(icons::glyph(
            if checked { &icons::TICK_02 } else { kind_icon(device.kind()) },
            IconSize::S14,
            t.ink,
        ));
        let trailing = if live { device.runtime_label() } else { "Stopped".to_owned() };
        let picked = device.clone();
        menu = menu.child(
            picker_row(
                look,
                format!("simulator/picker/{}", device.id),
                device.name.clone(),
                Some(lead),
                Some(trailing),
                live,
                move |s: &mut State| {
                    s.simulator.picker = false;
                    if s.simulator.selected.as_ref().map(|device| &device.id) != Some(&picked.id) {
                        super::pick(s, picked.clone());
                    }
                },
            )
            .checked(checked),
        );
    }
    menu = menu
        .child(el().key("simulator/picker/rule").w_full().h(1.0).my(4.0).fill(t.line))
        .child(picker_row(look, "simulator/picker/all".into(), "All simulators".into(), None, None, true, |s: &mut State| {
            s.simulator.picker = false;
            super::choose(s);
        }))
        .child(picker_row(look, "simulator/picker/attach".into(), "Attach simulator".into(), None, None, true, |s: &mut State| {
            s.simulator.picker = false;
            super::choose(s);
            super::set_attaching(s, true);
        }));
    layer.push(scrim_tx("simulator/picker-scrim", |s: &mut State, _: &mut Tx| s.simulator.picker = false));
    let surface = menu.fill(t.surface).radius(RADIUS_CARD).on_escape(|s: &mut State, _: &mut Tx| s.simulator.picker = false);
    layer.push(popover::anchored(
        &overlay_kit(look),
        with_shadows(surface, shadow_raised(t)),
        "simulator/choose",
        Placement::BottomStart,
        4.0,
    ));
}
