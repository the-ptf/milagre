//! This Mac › Computers › Map (`ThisMacMap.tsx`, `ComputerMap.tsx`, `computer-map.ts`): the phones and computers that
//! drive this one on the left, this one in the middle, the computers it drives on the right, each line naming its route.

use rune::{Color, El, Pixels, Shape, TextEdit, col, el, row, text, text_input};

use super::model::{ComputerView, seen_ago};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::settings::devices::model::PairedDevice;
use crate::theme::Look;
use crate::theme::elevation::{shadow_card, shadow_raised, with_shadows};
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CONTROL, RADIUS_WINDOW};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_12, TEXT_13, weight};

pub const HEIGHT: f32 = 440.0;
pub const EMPTY: &str = "No phones or other computers yet. Pair one in Phone & sharing, or add a computer below.";
const HUB: (f32, f32) = (176.0, 64.0);
const CARD: (f32, f32) = (240.0, 64.0);
const COLUMN_GAP: f32 = 168.0;
const ROW_GAP: f32 = 16.0;
const PADDING: f32 = 40.0;
const PILL_AT: f32 = 0.62;
pub const ZOOM_MIN: f32 = 0.25;
pub const ZOOM_MAX: f32 = 2.0;
const ZOOM_STEP: f32 = 1.25;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum LineState {
    Active,
    Degraded,
    Standby,
    Offline,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Laptop,
    Desktop,
    Phone,
    Tablet,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Direction {
    Out,
    In,
    Both,
}

/// `MapMachine`.
#[derive(Clone, Debug, PartialEq)]
pub struct Machine {
    pub id: String,
    pub name: String,
    pub kind: Kind,
    pub state: LineState,
    pub route: String,
    pub detail: String,
    pub direction: Direction,
}

fn tailnet(address: Option<&str>) -> bool {
    let Some(address) = address else { return false };
    let parts: Vec<u32> = address.split('.').filter_map(|p| p.parse().ok()).collect();
    parts.len() == 4 && parts[0] == 100 && (64..=127).contains(&parts[1])
}

/// `routeName`.
pub fn route_name(route: Option<&str>, address: Option<&str>, relay_host: Option<&str>) -> String {
    if route == Some("lan") {
        return if tailnet(address) { "Tailscale".into() } else { "LAN".into() };
    }
    let host = relay_host.unwrap_or_default();
    let host = host.split_once("://").map_or(host, |(_, rest)| rest);
    let host = host.split('/').next().unwrap_or_default();
    if host.is_empty() { "Relay".into() } else { host.into() }
}

/// `machineKindOf`.
pub fn kind_of(name: &str, phone: bool) -> Kind {
    let n = name.to_lowercase();
    let any = |words: &[&str]| words.iter().any(|w| n.contains(w));
    if any(&["ipad", "tablet"]) {
        Kind::Tablet
    } else if phone || any(&["iphone", "pixel", "galaxy", "android"]) {
        Kind::Phone
    } else if any(&["studio", "mini", "imac", "desktop", "tower"]) {
        Kind::Desktop
    } else {
        Kind::Laptop
    }
}

fn driven(view: &ComputerView, now: i64) -> Machine {
    let routes = 1 + usize::from(view.lan || !view.lan_routes.is_empty());
    let route = if view.online() {
        view.route.as_deref()
    } else if !view.lan_routes.is_empty() && view.relay_host.is_empty() {
        Some("lan")
    } else {
        Some("relay")
    };
    let (state, detail) = match view.state.as_str() {
        "online" => (LineState::Active, format!("Online · {routes} route{}", if routes == 1 { "" } else { "s" })),
        "connecting" | "reconnecting" => (LineState::Standby, "Connecting…".into()),
        "refused" => (LineState::Degraded, view.message.clone().unwrap_or_else(|| "Pair again with a new link".into())),
        "off" => (LineState::Offline, "Off".into()),
        _ => (LineState::Offline, seen_ago(view.last_seen, now).map_or_else(|| "Offline".into(), |ago| format!("Offline, seen {ago}"))),
    };
    Machine {
        id: format!("computer:{}", view.id),
        name: view.name.clone(),
        kind: kind_of(&view.name, false),
        state,
        route: route_name(route, view.address.as_deref(), Some(&view.relay_host)),
        detail,
        direction: Direction::Out,
    }
}

fn paired(device: &PairedDevice, now: i64) -> Machine {
    let name = device.name();
    Machine {
        id: format!("device:{}", device.key),
        kind: kind_of(&name, !device.computer),
        state: if device.route.is_some() { LineState::Active } else { LineState::Standby },
        route: device.route.as_deref().map_or_else(|| "Not connected".into(), |r| route_name(Some(r), None, None)),
        detail: device.seen_line(now),
        name,
        direction: Direction::In,
    }
}

/// `thisMacMachines`: the driven computers, then the paired devices, a computer on both sides folded into one.
pub fn machines(computers: &[ComputerView], devices: &[PairedDevice], now: i64) -> Vec<Machine> {
    let mut driven: Vec<Machine> = computers.iter().map(|c| driven(c, now)).collect();
    let mut left = Vec::new();
    for device in devices.iter().map(|d| paired(d, now)) {
        let joinable = !matches!(device.kind, Kind::Phone | Kind::Tablet);
        let key = device.name.trim().to_lowercase();
        match driven.iter_mut().find(|m| joinable && m.direction == Direction::Out && m.name.trim().to_lowercase() == key) {
            Some(machine) => machine.direction = Direction::Both,
            None => left.push(device),
        }
    }
    driven.extend(left);
    driven
}

/// A machine placed on the map.
#[derive(Clone, Debug, PartialEq)]
pub struct Placed {
    pub machine: Machine,
    pub rect: [f32; 4],
    pub left: bool,
}

/// `MachineMapLayout`.
#[derive(Clone, Debug, PartialEq)]
pub struct Layout {
    pub width: f32,
    pub height: f32,
    pub hub: [f32; 4],
    pub placed: Vec<Placed>,
}

fn by_state(a: &Machine, b: &Machine) -> std::cmp::Ordering {
    a.state.cmp(&b.state).then_with(|| a.name.cmp(&b.name))
}

/// `layoutMachineMap`.
pub fn layout(machines: &[Machine]) -> Layout {
    let mut left_column: Vec<Machine> = machines.iter().filter(|m| m.direction == Direction::In).cloned().collect();
    let mut right_column: Vec<Machine> = machines.iter().filter(|m| m.direction != Direction::In).cloned().collect();
    left_column.sort_by(by_state);
    right_column.sort_by(by_state);
    let column_height = |n: usize| if n == 0 { 0.0 } else { n as f32 * CARD.1 + (n - 1) as f32 * ROW_GAP };
    let inner = HUB.1.max(column_height(left_column.len())).max(column_height(right_column.len()));
    let height = inner + PADDING * 2.0;
    let hub_x = PADDING + if left_column.is_empty() { 0.0 } else { CARD.0 + COLUMN_GAP };
    let right_x = hub_x + HUB.0 + COLUMN_GAP;
    let width = if right_column.is_empty() { hub_x + HUB.0 } else { right_x + CARD.0 } + PADDING;
    let hub = [hub_x, PADDING + (inner - HUB.1) / 2.0, HUB.0, HUB.1];
    let place = |column: Vec<Machine>, x: f32, left: bool| -> Vec<Placed> {
        let top = PADDING + (inner - column_height(column.len())) / 2.0;
        column
            .into_iter()
            .enumerate()
            .map(|(i, machine)| Placed { machine, rect: [x, top + i as f32 * (CARD.1 + ROW_GAP), CARD.0, CARD.1], left })
            .collect()
    };
    let mut placed = place(left_column, PADDING, true);
    placed.extend(place(right_column, right_x, false));
    Layout { width, height, hub, placed }
}

fn curve_point(from: [f32; 2], to: [f32; 2], t: f32) -> [f32; 2] {
    let bend = (to[0] - from[0]) / 2.0;
    let u = 1.0 - t;
    let (a, b, c, d) = (u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t);
    [a * from[0] + b * (from[0] + bend) + c * (to[0] - bend) + d * to[0], (a + b) * from[1] + (c + d) * to[1]]
}

/// The ends of a machine's line, in the direction it is drawn.
pub fn ends(hub: [f32; 4], placed: &Placed) -> ([f32; 2], [f32; 2]) {
    let mid = placed.rect[1] + placed.rect[3] / 2.0;
    let hub_mid = hub[1] + hub[3] / 2.0;
    if placed.left {
        ([placed.rect[0] + placed.rect[2], mid], [hub[0], hub_mid])
    } else {
        ([hub[0] + hub[2], hub_mid], [placed.rect[0], mid])
    }
}

/// The route pill's centre on a line.
pub fn pill_at(hub: [f32; 4], placed: &Placed) -> [f32; 2] {
    let (from, to) = ends(hub, placed);
    curve_point(from, to, if placed.left { 1.0 - PILL_AT } else { PILL_AT })
}

/// `fitZoom`.
pub fn fit_zoom(layout: &Layout, viewport: [f32; 2]) -> f32 {
    (viewport[0] / layout.width).min(viewport[1] / layout.height).clamp(ZOOM_MIN, 1.0)
}

/// `zoomStep`.
pub fn zoom_step(zoom: f32, inward: bool) -> f32 {
    (if inward { zoom * ZOOM_STEP } else { zoom / ZOOM_STEP }).clamp(ZOOM_MIN, ZOOM_MAX)
}

/// `matchesMachine`.
pub fn matches(machine: &Machine, query: &str) -> bool {
    let words: Vec<String> = query.split_whitespace().map(str::to_lowercase).collect();
    let text = format!("{} {} {}", machine.name, machine.route, machine.detail).to_lowercase();
    words.iter().all(|word| text.contains(word.as_str()))
}

fn stroke(look: Look, state: LineState) -> Color {
    let t = look.t;
    match state {
        LineState::Active => t.green,
        LineState::Degraded => t.red,
        LineState::Standby | LineState::Offline => t.ink4,
    }
}

fn pill_colors(look: Look, state: LineState) -> (Color, Color) {
    let t = look.t;
    match state {
        LineState::Active => (t.green_tint, t.green_ink),
        LineState::Standby => (t.field, t.ink2),
        LineState::Offline => (t.field, t.ink3),
        LineState::Degraded => (t.red_tint, t.red_ink),
    }
}

fn icon(kind: Kind) -> &'static rune::Icon {
    match kind {
        Kind::Laptop => &icons::LAPTOP,
        Kind::Desktop => &icons::COMPUTER,
        Kind::Phone => &icons::SMARTPHONE,
        Kind::Tablet => &icons::TABLET_01,
    }
}

fn sample(from: [f32; 2], to: [f32; 2]) -> Vec<[f32; 2]> {
    (0..=32).map(|i| curve_point(from, to, i as f32 / 32.0)).collect()
}

fn dashed(points: &[[f32; 2]]) -> Vec<Vec<[f32; 2]>> {
    let mut dashes = Vec::new();
    let mut current = vec![points[0]];
    let (mut walked, mut on) = (0.0, true);
    for pair in points.windows(2) {
        let [a, b] = [pair[0], pair[1]];
        let length = ((b[0] - a[0]).powi(2) + (b[1] - a[1]).powi(2)).sqrt();
        walked += length;
        if on {
            current.push(b);
        }
        if walked >= 4.0 {
            walked = 0.0;
            if on {
                dashes.push(std::mem::take(&mut current));
            } else {
                current = vec![b];
            }
            on = !on;
        }
    }
    if on && current.len() > 1 {
        dashes.push(current);
    }
    dashes
}

fn arrowhead(tip: [f32; 2], toward: [f32; 2]) -> Vec<[f32; 2]> {
    let (dx, dy) = (tip[0] - toward[0], tip[1] - toward[1]);
    let length = (dx * dx + dy * dy).sqrt().max(0.001);
    let (ux, uy) = (dx / length, dy / length);
    let back = [tip[0] - ux * 7.0, tip[1] - uy * 7.0];
    vec![[back[0] - uy * 4.0, back[1] + ux * 4.0], tip, [back[0] + uy * 4.0, back[1] - ux * 4.0]]
}

fn lines(look: Look, layout: &Layout, faded: &dyn Fn(&Machine) -> bool) -> Shape {
    let mut shape = Shape::new().view_box(layout.width, layout.height);
    for placed in &layout.placed {
        let state = placed.machine.state;
        let mut color = stroke(look, state);
        if faded(&placed.machine) {
            color = color.alpha(0.3);
        }
        let width = if state == LineState::Active { 2.0 } else { 1.5 };
        let (from, to) = ends(layout.hub, placed);
        let points = sample(from, to);
        if state == LineState::Offline {
            for dash in dashed(&points) {
                shape = shape.stroke(dash, width, color);
            }
        } else {
            shape = shape.stroke(points.clone(), width, color);
        }
        shape = shape.stroke(arrowhead(to, points[points.len() - 2]), 1.6, color);
        if placed.machine.direction == Direction::Both {
            shape = shape.stroke(arrowhead(from, points[1]), 1.6, color);
        }
    }
    shape
}

fn tile(look: Look, kind: Kind, state: Option<LineState>, hub: bool) -> El {
    let t = look.t;
    let dot = state.map(|state| {
        el().size(10.0, 10.0)
            .radius(5.0)
            .fill(if state == LineState::Active { t.green } else { stroke(look, state) })
            .border(2.0, t.surface)
            .absolute(24.0, 24.0)
    });
    el().size(32.0, 32.0)
        .radius(RADIUS_CONTROL)
        .fill(if hub { t.ink } else { t.field })
        .center()
        .child(icons::glyph(icon(kind), IconSize::S16, if hub { t.on_ink } else { t.ink2 }))
        .children(dot)
}

fn names(look: Look, name: &str, detail: &str) -> El {
    let t = look.t;
    col()
        .grow(1.0)
        .min_w(0.0)
        .gap(2.0)
        .child(text(name.to_string()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).truncate())
        .child(text(detail.to_string()).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3).truncate())
}

fn dot_tile() -> Pixels {
    let side = 40;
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

fn legend(look: Look) -> El {
    let t = look.t;
    let entry = |label: &str, state: LineState, both: bool| {
        let mut shape = Shape::new().view_box(20.0, 10.0);
        let color = stroke(look, state);
        shape = if state == LineState::Offline {
            dashed(&[[2.0, 5.0], [6.0, 5.0], [10.0, 5.0], [14.0, 5.0], [18.0, 5.0]]).into_iter().fold(shape, |s, d| s.stroke(d, 1.6, color))
        } else {
            shape.stroke(vec![[2.0, 5.0], [18.0, 5.0]], 1.6, color)
        };
        if both {
            shape = shape.stroke(arrowhead([18.0, 5.0], [10.0, 5.0]), 1.6, color).stroke(arrowhead([2.0, 5.0], [10.0, 5.0]), 1.6, color);
        }
        row()
            .gap(6.0)
            .center_y()
            .child(el().size(20.0, 10.0).shape(shape).a11y_hidden())
            .child(text(label.to_string()).font(look.ui(TEXT_11)).color(t.ink2))
    };
    with_shadows(
        row()
            .key("settings/computers/map/legend")
            .gap(10.0)
            .center_y()
            .px(12.0)
            .py(8.0)
            .radius(RADIUS_CONTROL)
            .fill(t.surface)
            .child(entry("In use", LineState::Active, false))
            .child(entry("Standby", LineState::Standby, false))
            .child(entry("Offline", LineState::Offline, false))
            .child(entry("Refused", LineState::Degraded, false))
            .child(entry("Two-way", LineState::Standby, true)),
        shadow_raised(look.t),
    )
}

fn zoom_bar(look: Look, zoom: f32) -> El {
    let t = look.t;
    let button = |key: &str, label: &str, glyph: &'static rune::Icon, enabled: bool, press: fn(&mut State)| {
        el().key(format!("settings/computers/map/{key}"))
            .role("button")
            .label(label.to_string())
            .help(label.to_string())
            .size(28.0, 28.0)
            .radius(RADIUS_CONTROL)
            .center()
            .hover(t.hover)
            .disabled(!enabled)
            .on_press(move |s: &mut State| {
                if enabled {
                    press(s);
                }
            })
            .child(icons::glyph(glyph, IconSize::S14, if enabled { t.ink2 } else { t.ink4 }))
    };
    with_shadows(
        row()
            .key("settings/computers/map/zoom")
            .gap(2.0)
            .padding(2.0)
            .center_y()
            .radius(RADIUS_CONTROL)
            .fill(t.surface)
            .child(button("zoom-out", "Zoom out", &icons::MINUS_SIGN, zoom > ZOOM_MIN, |s| s.computers_zoom(false)))
            .child(text(format!("{}%", (zoom * 100.0).round())).font(look.ui(TEXT_12)).color(t.ink2).w(40.0).align(rune::Align::Center))
            .child(button("zoom-in", "Zoom in", &icons::PLUS_SIGN, zoom < ZOOM_MAX, |s| s.computers_zoom(true)))
            .child(button("fit", "Fit the map", &icons::FIT_TO_SCREEN, true, |s| s.settings.pages.computers.zoom = None)),
        shadow_raised(look.t),
    )
}

fn search(look: Look, query: &TextEdit) -> El {
    let t = look.t;
    let field = text_input(query, look.ui(TEXT_12))
        .key("settings/computers/map/search")
        .label("Find a computer")
        .placeholder("Find a computer", t.ink3)
        .caret(t.ink, t.accent.alpha(0.25))
        .color(t.ink)
        .single_line()
        .grow(1.0)
        .min_w(0.0)
        .on_edit(|s: &mut State| &mut s.settings.pages.computers.query);
    with_shadows(
        row()
            .h(32.0)
            .w(224.0)
            .px(10.0)
            .gap(8.0)
            .center_y()
            .radius(RADIUS_CONTROL)
            .fill(t.surface)
            .child(icons::glyph(&icons::SEARCH_01, IconSize::S14, t.ink3))
            .child(field),
        shadow_raised(look.t),
    )
}

/// The map in a viewport `width` points wide.
pub fn view(look: Look, s: &State, hub_name: &str, hub_label: &str, machines: &[Machine], width: f32) -> El {
    let t = look.t;
    let page = &s.settings.pages.computers;
    let layout = layout(machines);
    let zoom = page.zoom.unwrap_or_else(|| fit_zoom(&layout, [width, HEIGHT]));
    let pan = [(width - layout.width * zoom) / 2.0, (HEIGHT - layout.height * zoom) / 2.0];
    let query = page.query.text.trim().to_string();
    let faded = |m: &Machine| !query.is_empty() && !matches(m, &query);
    let mut canvas = el()
        .w(layout.width)
        .h(layout.height)
        .absolute(0.0, 0.0)
        .child(el().w(layout.width).h(layout.height).absolute(0.0, 0.0).shape(lines(look, &layout, &faded)).a11y_hidden());
    for placed in &layout.placed {
        let [x, y] = pill_at(layout.hub, placed);
        let (fill, ink) = pill_colors(look, placed.machine.state);
        let label = &placed.machine.route;
        let w = label.chars().count() as f32 * 6.2 + 16.0;
        canvas = canvas.child(
            el().absolute(x - w / 2.0, y - 10.0)
                .w(w)
                .h(20.0)
                .radius(10.0)
                .fill(t.surface)
                .opacity(if faded(&placed.machine) { 0.3 } else { 1.0 })
                .child(
                    row()
                        .w_full()
                        .h_full()
                        .radius(10.0)
                        .fill(fill)
                        .center()
                        .child(text(label.clone()).font(look.ui(weight(TEXT_11, MEDIUM))).color(ink)),
                ),
        );
    }
    let [hx, hy, hw, hh] = layout.hub;
    canvas = canvas.child(with_shadows(
        row()
            .key("settings/computers/map/hub")
            .role("listitem")
            .label(format!("{hub_name}, {hub_label}"))
            .absolute(hx, hy)
            .size(hw, hh)
            .px(12.0)
            .gap(12.0)
            .center_y()
            .radius(RADIUS_WINDOW)
            .fill(t.surface)
            .child(tile(look, kind_of(hub_name, false), None, true))
            .child(names(look, hub_name, hub_label)),
        shadow_raised(look.t),
    ));
    for placed in &layout.placed {
        let m = &placed.machine;
        let [x, y, w, h] = placed.rect;
        let state = match m.state {
            LineState::Active => "in use",
            LineState::Standby => "standby",
            LineState::Offline => "offline",
            LineState::Degraded => "refused",
        };
        canvas = canvas.child(with_shadows(
            row()
                .key(format!("settings/computers/map/{}", m.id))
                .role("listitem")
                .label(format!("{}, {}, {} {state}", m.name, m.detail, m.route))
                .absolute(x, y)
                .size(w, h)
                .px(12.0)
                .gap(12.0)
                .center_y()
                .radius(RADIUS_CARD)
                .fill(t.surface)
                .opacity(if faded(m) { 0.4 } else { 1.0 })
                .child(tile(look, m.kind, Some(m.state), false))
                .child(names(look, &m.name, &m.detail)),
            shadow_card(look.t),
        ));
    }
    let dots = DOTS
        .with(|tile| el().w_full().h_full().absolute(0.0, 0.0).pixels_tile(tile, [20.0 * zoom, 20.0 * zoom]).pixels_tint(t.line_strong));
    let overlay = if machines.is_empty() {
        el().absolute(0.0, HEIGHT - 80.0)
            .w_full()
            .child(text(EMPTY).key("settings/computers/map/empty").font(look.ui(TEXT_12)).color(t.ink3).align(rune::Align::Center).w_full())
    } else {
        el().absolute(12.0, 12.0).child(search(look, &page.query))
    };
    el().key("settings/computers/map")
        .role("list")
        .label("Computer map")
        .w_full()
        .h(HEIGHT)
        .fill(t.canvas)
        .clip_rounded(0.0)
        .child(dots.a11y_hidden())
        .child(el().absolute(pan[0], pan[1]).w(layout.width).h(layout.height).origin(0.0, 0.0).scale(zoom).child(canvas))
        .child(overlay)
        .child(el().absolute(12.0, HEIGHT - 12.0 - 30.0).child(legend(look)))
        .child(el().absolute(width - 12.0 - 132.0, HEIGHT - 12.0 - 32.0).child(zoom_bar(look, zoom)))
}
