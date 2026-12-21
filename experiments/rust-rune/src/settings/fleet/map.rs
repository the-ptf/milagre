//! The Devices page's map (`FleetDevicesMap.tsx`, `ComputerMap.tsx`): this computer in the middle, the devices that use
//! it on the left and the computers it reaches on the right, each line with its route. Nothing moves: no traffic dots,
//! no flow and no breathing.

use rune::{Color, El, Pixels, Shape, TextEdit, el, row, text, text_input};

use super::machines::{Machine, MapState};
use super::page::details;
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::settings::computers::map::{
    self, DOTS, Direction, LineState, ZOOM_MAX, ZOOM_MIN, arrowhead, ends, fit_zoom, layout, names, pill_at, sample, tile, zoom_step,
};
use crate::settings::computers::this_mac::map_width;
use crate::settings::devices::model::this_computer_title;
use crate::settings::rows::surfaces;
use crate::theme::Look;
use crate::theme::elevation::{shadow_card, shadow_raised, with_shadows};
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CONTROL, RADIUS_WINDOW};
use crate::theme::typography::{MEDIUM, TEXT_11, TEXT_12, weight};
use crate::ui::overlay::popover::popover;
use crate::ui::overlay::{Layer, Spot};

pub const MAP_HEIGHT: f32 = 360.0;
pub const SEARCH_LABEL: &str = "Find a device";

fn rank(state: MapState) -> LineState {
    match state {
        MapState::Waiting | MapState::Connecting | MapState::Active => LineState::Active,
        MapState::Degraded => LineState::Degraded,
        MapState::Standby => LineState::Standby,
        MapState::Offline => LineState::Offline,
    }
}

fn stroke(look: Look, state: MapState) -> Color {
    let t = look.t;
    match state {
        MapState::Active => t.green,
        MapState::Degraded => t.red,
        MapState::Waiting => t.orange,
        MapState::Connecting => t.ink3,
        MapState::Standby | MapState::Offline => t.ink4,
    }
}

fn pill(look: Look, state: MapState) -> (Color, Color) {
    let t = look.t;
    match state {
        MapState::Active => (t.green_tint, t.green_ink),
        MapState::Standby | MapState::Connecting => (t.field, t.ink2),
        MapState::Offline => (t.field, t.ink3),
        MapState::Degraded => (t.red_tint, t.red_ink),
        MapState::Waiting => (t.orange_tint, t.orange_ink),
    }
}

/// The dash and the gap of a line, in points; `None` draws it solid (`6 4` waiting, `3 5` connecting, `4 4` offline).
pub fn dash(state: MapState) -> Option<(f32, f32)> {
    match state {
        MapState::Waiting => Some((6.0, 4.0)),
        MapState::Connecting => Some((3.0, 5.0)),
        MapState::Offline => Some((4.0, 4.0)),
        _ => None,
    }
}

fn dashed(points: &[[f32; 2]], on_for: f32, off_for: f32) -> Vec<Vec<[f32; 2]>> {
    let mut dashes = Vec::new();
    let mut current = vec![points[0]];
    let (mut walked, mut on) = (0.0, true);
    for pair in points.windows(2) {
        let [a, b] = [pair[0], pair[1]];
        walked += ((b[0] - a[0]).powi(2) + (b[1] - a[1]).powi(2)).sqrt();
        if on {
            current.push(b);
        }
        if walked >= if on { on_for } else { off_for } {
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

fn lines(look: Look, layout: &map::Layout, machines: &[&Machine], faded: &dyn Fn(&Machine) -> bool) -> Shape {
    let mut shape = Shape::new().view_box(layout.width, layout.height);
    for (placed, machine) in layout.placed.iter().zip(machines) {
        let mut color = stroke(look, machine.state);
        if faded(machine) {
            color = color.alpha(0.3);
        }
        let width = if machine.state == MapState::Active { 2.0 } else { 1.5 };
        let (from, to) = ends(layout.hub, placed);
        let points = sample(from, to);
        match dash(machine.state) {
            Some((on, off)) => {
                for piece in dashed(&points, on, off) {
                    shape = shape.stroke(piece, width, color);
                }
            }
            None => shape = shape.stroke(points.clone(), width, color),
        }
        shape = shape.stroke(arrowhead(to, points[points.len() - 2]), 1.6, color);
        if machine.direction == Direction::Both {
            shape = shape.stroke(arrowhead(from, points[1]), 1.6, color);
        }
    }
    shape
}

fn legend(look: Look) -> El {
    let t = look.t;
    let entry = |label: &str, state: MapState| {
        let color = stroke(look, state);
        let mut shape = Shape::new().view_box(20.0, 10.0);
        shape = match dash(state) {
            Some((on, off)) => {
                let line = [[2.0, 5.0], [6.0, 5.0], [10.0, 5.0], [14.0, 5.0], [18.0, 5.0]];
                dashed(&line, on / 2.0, off / 2.0).into_iter().fold(shape, |shape, piece| shape.stroke(piece, 1.6, color))
            }
            None => shape.stroke(vec![[2.0, 5.0], [18.0, 5.0]], 1.6, color),
        };
        row()
            .gap(6.0)
            .center_y()
            .child(el().size(20.0, 10.0).shape(shape).a11y_hidden())
            .child(text(label.to_string()).font(look.ui(TEXT_11)).color(t.ink2))
    };
    with_shadows(
        row()
            .key("settings/fleet/map/legend")
            .gap(10.0)
            .center_y()
            .px(12.0)
            .py(8.0)
            .radius(RADIUS_CONTROL)
            .fill(t.surface)
            .child(entry("In use", MapState::Active))
            .child(entry("Standby", MapState::Standby))
            .child(entry("Offline", MapState::Offline))
            .child(entry("Waiting", MapState::Waiting)),
        shadow_raised(t),
    )
}

fn search(look: Look, query: &TextEdit) -> El {
    let t = look.t;
    let field = text_input(query, look.ui(TEXT_12))
        .key("settings/fleet/map/search")
        .label(SEARCH_LABEL)
        .placeholder(SEARCH_LABEL, t.ink3)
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
        shadow_raised(t),
    )
}

fn zoom_bar(look: Look, zoom: f32) -> El {
    let t = look.t;
    let button = |key: &str, label: &str, glyph: &'static rune::Icon, enabled: bool, press: fn(&mut State)| {
        el().key(format!("settings/fleet/map/{key}"))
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
            .key("settings/fleet/map/zoom")
            .gap(2.0)
            .padding(2.0)
            .center_y()
            .radius(RADIUS_CONTROL)
            .fill(t.surface)
            .child(button("zoom-out", "Zoom out", &icons::MINUS_SIGN, zoom > ZOOM_MIN, |s| s.fleet_zoom(false)))
            .child(text(format!("{}%", (zoom * 100.0).round())).font(look.ui(TEXT_12)).color(t.ink2).w(40.0).align(rune::Align::Center))
            .child(button("zoom-in", "Zoom in", &icons::PLUS_SIGN, zoom < ZOOM_MAX, |s| s.fleet_zoom(true)))
            .child(button("fit", "Fit the map", &icons::FIT_TO_SCREEN, true, |s| s.settings.pages.fleet.cards.zoom = None)),
        shadow_raised(t),
    )
}

fn plain(machine: &Machine) -> map::Machine {
    map::Machine {
        id: machine.id.clone(),
        name: machine.name.clone(),
        kind: machine.kind,
        state: rank(machine.state),
        route: machine.route.clone(),
        detail: machine.detail.clone(),
        direction: machine.direction,
    }
}

impl State {
    fn fleet_map_machines(&self) -> (Vec<Machine>, bool) {
        let all = self.fleet_machines();
        let related: Vec<Machine> = all.into_iter().filter(|m| m.related).collect();
        if related.is_empty() { (super::machines::ghosts(), true) } else { (related, false) }
    }

    fn fleet_map_layout(&self) -> (map::Layout, Vec<Machine>, bool) {
        let (machines, ghost) = self.fleet_map_machines();
        let mut plain: Vec<map::Machine> = machines.iter().map(plain).collect();
        plain.sort_by(|a, b| a.state.cmp(&b.state).then_with(|| a.name.cmp(&b.name)));
        let layout = layout(&plain);
        let ordered: Vec<Machine> =
            layout.placed.iter().filter_map(|placed| machines.iter().find(|m| m.id == placed.machine.id).cloned()).collect();
        (layout, ordered, ghost)
    }

    /// The map's Zoom in and Zoom out, from the zoom shown.
    pub fn fleet_zoom(&mut self, inward: bool) {
        let (layout, _, _) = self.fleet_map_layout();
        let shown = self.settings.pages.fleet.cards.zoom.unwrap_or_else(|| fit_zoom(&layout, [map_width(self), MAP_HEIGHT]));
        self.settings.pages.fleet.cards.zoom = Some(zoom_step(shown, inward));
    }
}

/// The map in a viewport `width` points wide.
pub fn view(look: Look, s: &State, layer: &mut Layer) -> El {
    let t = look.t;
    let width = map_width(s);
    let (layout, machines, ghost) = s.fleet_map_layout();
    let zoom = s.settings.pages.fleet.cards.zoom.unwrap_or_else(|| fit_zoom(&layout, [width, MAP_HEIGHT]));
    let pan = [(width - layout.width * zoom) / 2.0, (MAP_HEIGHT - layout.height * zoom) / 2.0];
    let query = s.settings.pages.computers.query.text.trim().to_string();
    let faded = |m: &Machine| !query.is_empty() && !map::matches(&plain(m), &query);
    let refs: Vec<&Machine> = machines.iter().collect();
    let mut canvas = el()
        .w(layout.width)
        .h(layout.height)
        .absolute(0.0, 0.0)
        .child(el().w(layout.width).h(layout.height).absolute(0.0, 0.0).shape(lines(look, &layout, &refs, &faded)).a11y_hidden());
    for (placed, machine) in layout.placed.iter().zip(&machines) {
        let [x, y] = pill_at(layout.hub, placed);
        let (fill, ink) = pill(look, machine.state);
        let w = machine.route.chars().count() as f32 * 6.2 + 16.0;
        if machine.route.is_empty() {
            continue;
        }
        canvas = canvas.child(
            el().absolute(x - w / 2.0, y - 10.0)
                .w(w)
                .h(20.0)
                .radius(10.0)
                .fill(t.surface)
                .opacity(if faded(machine) { 0.3 } else { 1.0 })
                .child(
                    row()
                        .w_full()
                        .h_full()
                        .radius(10.0)
                        .fill(fill)
                        .center()
                        .child(text(machine.route.clone()).font(look.ui(weight(TEXT_11, MEDIUM))).color(ink)),
                ),
        );
    }
    let hub_name = s.settings_this_mac();
    let role =
        s.fleet_me().map(|me| format!("{} · {}", this_computer_title(), me.role.id())).unwrap_or_else(|| this_computer_title().to_owned());
    let [hx, hy, hw, hh] = layout.hub;
    canvas = canvas.child(with_shadows(
        row()
            .key("settings/fleet/map/hub")
            .role("listitem")
            .label(format!("{hub_name}, {role}"))
            .absolute(hx, hy)
            .size(hw, hh)
            .px(12.0)
            .gap(12.0)
            .center_y()
            .radius(RADIUS_WINDOW)
            .fill(t.surface)
            .child(tile(look, map::kind_of(&hub_name, false), None, true))
            .child(names(look, &hub_name, &role)),
        shadow_raised(t),
    ));
    let mut anchors: Vec<El> = Vec::new();
    for (placed, machine) in layout.placed.iter().zip(&machines) {
        let [x, y, w, h] = placed.rect;
        let key = format!("settings/fleet/map/{}", machine.id);
        let dot = (!ghost).then(|| {
            let (_, ink) = pill(look, machine.state);
            el().absolute(24.0, 24.0)
                .size(10.0, 10.0)
                .radius(5.0)
                .fill(if machine.state == MapState::Active { t.green } else { ink })
                .border(2.0, t.surface)
        });
        let body = row()
            .key(key.clone())
            .role(if ghost { "listitem" } else { "button" })
            .label(format!("{}, {}, {} {}", machine.name, machine.detail, machine.route, machine.state.label()))
            .size(w, h)
            .px(12.0)
            .gap(12.0)
            .center_y()
            .radius(RADIUS_CARD)
            .fill(t.surface)
            .opacity(if faded(machine) {
                0.4
            } else if ghost {
                0.7
            } else {
                1.0
            })
            .border(1.0, if ghost { t.line_strong } else { t.surface })
            .hover(t.hover)
            .child(el().size(32.0, 32.0).child(tile(look, machine.kind, None, false)).children(dot))
            .child(names(look, &machine.name, &machine.detail));
        let card = if ghost {
            body.on_press(|s: &mut State| s.fleet_add_or_join())
        } else {
            let (open, toggled) = (s.settings.surfaces.is_open(&key), key.clone());
            let anchor = el().absolute(pan[0] + x * zoom, pan[1] + y * zoom).size(w * zoom, h * zoom);
            let spot = Spot::of(&s.settings.surfaces, &key, &machine.name);
            anchors.push(anchor.child(popover(
                look,
                spot,
                el().size(w * zoom, h * zoom).a11y_hidden(),
                details(look, s, machine),
                surfaces,
                layer,
            )));
            body.expanded(open).on_press(move |s: &mut State| s.settings.surfaces.toggle(&toggled))
        };
        canvas = canvas.child(with_shadows(el().absolute(x, y).size(w, h).radius(RADIUS_CARD).child(card), shadow_card(t)));
    }
    let dots = DOTS.with(|tile: &Pixels| {
        el().w_full().h_full().absolute(0.0, 0.0).pixels_tile(tile, [20.0 * zoom, 20.0 * zoom]).pixels_tint(t.line_strong)
    });
    let search_box = if ghost { None } else { Some(el().absolute(12.0, 12.0).child(search(look, &s.settings.pages.computers.query))) };
    let body = el()
        .key("settings/fleet/map")
        .role("list")
        .label("Device map")
        .w_full()
        .h(MAP_HEIGHT)
        .fill(t.canvas)
        .clip_rounded(RADIUS_CARD)
        .child(dots.a11y_hidden())
        .children(anchors)
        .child(el().absolute(pan[0], pan[1]).w(layout.width).h(layout.height).origin(0.0, 0.0).scale(zoom).child(canvas))
        .children(search_box)
        .child(el().absolute(12.0, MAP_HEIGHT - 12.0 - 30.0).child(legend(look)))
        .child(el().absolute(width - 12.0 - 132.0, MAP_HEIGHT - 12.0 - 32.0).child(zoom_bar(look, zoom)));
    with_shadows(body, shadow_card(t))
}
