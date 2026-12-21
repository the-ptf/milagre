//! Angelo's header (`OrchestratorHeader`): the pill ([`pill`], `AngeloPill`) between two equal halves, with the side
//! panel's toggle in the right one. The pill opens the views (Chat, Today, Board while the board shows, Routines),
//! Brain (Angelo's own Chat) and Angelo's settings. While the side panel shows beside the thread, the controls span its
//! width, with the toggle at its right edge.

use rune::{El, Icon, Tx, col, el, row, text};

use super::View;
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_MD, CONTROL_SM, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_11, TEXT_12, TEXT_13, TEXT_15, weight};
use crate::ui::button::{IconButton, IconSide, Toggle};
use crate::ui::chip::{PillTone, glass};
use crate::ui::overlay::popover::popover;
use crate::ui::overlay::{Access, Layer, Spot};

/// The header's height (`--window-chrome-height`).
pub const HEIGHT: f32 = 44.0;

/// Whether the side panel's toggle shows: beside the thread, while no task's Chat takes the panel's place.
pub fn side_toggle_shown(s: &State) -> bool {
    s.angelo.shown_view() == View::Chat && s.angelo.pane.is_none()
}

/// The controls: the side panel's toggle, in a group as wide as the panel while it shows.
pub fn controls(s: &State, look: Look) -> El {
    let side = side_toggle_shown(s);
    let mut group = row().key("angelo/header/controls").gap(8.0).center_y().justify_end();
    if side && s.angelo.side.shown {
        group = group.w(s.angelo.side.width);
    }
    if side {
        let shown = s.angelo.side.shown;
        group = group.child(
            IconButton::new(
                "angelo/side-toggle",
                if shown { &icons::PANEL_RIGHT_CLOSE } else { &icons::PANEL_RIGHT_OPEN },
                if shown { "Hide the side panel" } else { "Show the side panel" },
            )
            .size(IconSide::S32)
            .toggle(if shown { Toggle::On } else { Toggle::Off })
            .on_press(|s: &mut State, _: &mut Tx| s.angelo.side.toggle())
            .build(look),
        );
    }
    group
}

const MENU: &str = "angelo/pill";
const MENU_WIDTH: f32 = 260.0;
const NAME_MAX: f32 = 280.0;

fn views(s: &State) -> Vec<(View, &'static str, &'static Icon)> {
    let mut views: Vec<(View, &'static str, &'static Icon)> =
        vec![(View::Chat, "Chat", &icons::BUBBLE_CHAT), (View::Today, "Today", &icons::SUN_03)];
    if !s.angelo.snapshot.board_hidden {
        views.push((View::Board, "Board", &icons::KANBAN));
    }
    views.push((View::Routines, "Routines", &icons::TIME_SCHEDULE));
    views
}

fn menu_row(
    look: Look,
    key: String,
    icon: &'static Icon,
    title: String,
    checked: bool,
    press: impl Fn(&mut State, &mut Tx) + 'static,
) -> El {
    let t = look.t;
    let line = row()
        .key(key)
        .role(if checked { "menuitemradio" } else { "menuitem" })
        .label(title.clone())
        .checked(checked)
        .focusable(true)
        .w_full()
        .h(CONTROL_MD)
        .px(8.0)
        .gap(8.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .hover(t.hover)
        .on_press_tx(press)
        .child(el().size(20.0, 20.0).center().child(icons::glyph(icon, IconSize::S16, t.ink2)))
        .child(text(title).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink).truncate().grow(1.0).min_w(0.0));
    if checked { line.child(icons::glyph(&icons::TICK_02, IconSize::S14, t.ink2)) } else { line }
}

/// `AngeloPill`: Angelo's avatar and name in a glass capsule; it opens the views and Angelo's options.
pub fn pill(s: &State, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let snapshot = &s.angelo.snapshot;
    let name = snapshot.name.clone();
    let needs = s.angelo_cards().iter().filter(|card| card.column == super::tasks::Column::Needs).count();
    let views = views(s);
    let current = s.angelo.shown_view();
    let current_label = views.iter().find(|(view, ..)| *view == current).map_or("Chat", |(_, label, _)| label);
    let mut base = row()
        .key("angelo/pill-button")
        .role("button")
        .label(if needs > 0 { format!("{name}, {current_label}, {needs} waiting for you") } else { format!("{name}, {current_label}") })
        .h(CONTROL_SM)
        .pl(4.0)
        .pr(8.0)
        .gap(6.0)
        .center_y()
        .radius(CONTROL_SM / 2.0)
        .no_window_drag()
        .child(crate::settings::angelo::look::mascot(look, 20.0, &snapshot.color))
        .child(text(name.clone()).font(look.ui(weight(TEXT_12, SEMIBOLD))).color(t.ink).truncate().max_w(NAME_MAX));
    if current != View::Chat {
        base = base.child(text(current_label).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).nowrap());
    }
    if needs > 0 {
        base = base.child(
            el().h(16.0)
                .min_w(16.0)
                .px(4.0)
                .center()
                .radius(8.0)
                .fill(t.orange_tint)
                .child(text(needs.to_string()).font(look.ui(weight(TEXT_11, SEMIBOLD))).color(t.orange_ink)),
        );
    }
    base = base.child(icons::glyph(&icons::ARROW_DOWN_01, IconSize::S12, t.ink3));
    let trigger = glass(look, base, PillTone::Ink);
    let projects = s.angelo.projects.len();
    let line = format!(
        "{projects} {}{}",
        if projects == 1 { "Project" } else { "Projects" },
        if needs > 0 { format!(" \u{b7} {needs} waiting for you") } else { String::new() }
    );
    let mut content = col()
        .w(MENU_WIDTH)
        .padding(4.0)
        .child(
            row()
                .px(8.0)
                .pt(6.0)
                .pb(10.0)
                .gap(12.0)
                .center_y()
                .child(crate::settings::angelo::look::mascot(look, 36.0, &snapshot.color))
                .child(
                    col()
                        .min_w(0.0)
                        .child(text(name.clone()).font(look.ui(weight(TEXT_15, SEMIBOLD))).color(t.ink).truncate())
                        .child(text(line).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).truncate()),
                ),
        )
        .child(el().h(1.0).w_full().fill(t.line).mt(4.0).mb(4.0))
        .child(row().h(24.0).px(8.0).center_y().child(text("View").font(look.ui(weight(TEXT_11, MEDIUM))).color(t.ink3)));
    for (view, label, icon) in views {
        content = content.child(menu_row(
            look,
            format!("{MENU}/view/{}", label.to_lowercase()),
            icon,
            label.into(),
            view == current,
            move |s, _| {
                s.surfaces.close();
                s.angelo_show_view(view);
            },
        ));
    }
    content = content
        .child(el().h(1.0).w_full().fill(t.line).mt(4.0).mb(4.0))
        .child(menu_row(look, format!("{MENU}/assistant"), &icons::BRAIN, "Brain".into(), false, |s, _| {
            s.surfaces.close();
            s.angelo_open_assistant();
        }))
        .child(menu_row(look, format!("{MENU}/settings"), &icons::SETTINGS_01, format!("{name} settings"), false, |s, _| {
            s.surfaces.close();
            s.open_settings(Some(crate::settings::nav::Section::Experimental));
            s.settings_open_angelo();
        }));
    let access: Access<State> = |s| &mut s.surfaces;
    popover(look, Spot::of(&s.surfaces, MENU, "Angelo"), trigger, content, access, layer)
}

const PILL_ROOM: f32 = 136.0;
const EDGE_PAD: f32 = 12.0;

/// The right padding that puts the pill at the window's centre (`pillCenter`): the room the sidebar takes on the
/// left is left free on the right too, unless the controls there would no longer fit beside the pill.
fn centring_pad(s: &State) -> f32 {
    let left = crate::workspace::main_left(s);
    let controls = if side_toggle_shown(s) && s.angelo.side.shown { s.angelo.side.width } else { 32.0 };
    let even = left + EDGE_PAD;
    if s.window()[0] - 2.0 * even >= PILL_ROOM + 2.0 * controls { (even - crate::workspace::GUTTER).max(EDGE_PAD) } else { EDGE_PAD }
}

pub fn view(s: &State, look: Look, layer: &mut Layer) -> El {
    row()
        .key("angelo/header")
        .w_full()
        .h(HEIGHT)
        .pl(EDGE_PAD)
        .pr(centring_pad(s))
        .gap(8.0)
        .center_y()
        .child(el().grow(1.0).w(0.0))
        .child(pill(s, look, layer))
        .child(row().grow(1.0).w(0.0).justify_end().child(controls(s, look)))
}
