//! The list (`RoutinesPage.tsx`): Routines and New Routine, each computer's problem, the Show and Computer filters,
//! the Heartbeats and Triggers cards, and the empty states.

use rune::{El, col, el, row, text};

use super::row::{self as routine_row, RowLook};
use super::{Show, unread_routines};
use crate::app::State;
use crate::data::LOCAL;
use crate::data::routines::Routine;
use crate::icons::{self, IconSize};
use crate::logic::routines::words::{group_routines, routine_meta, routine_status};
use crate::theme::Look;
use crate::theme::elevation::{shadow_card, with_shadows};
use crate::theme::metrics::RADIUS_CARD;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_13, TEXT_22, weight};
use crate::ui::button::Button;
use crate::ui::chip::{Chip, ChipKind};
use crate::ui::overlay::menu::menu;
use crate::ui::overlay::{Layer, Spot};
use crate::ui::scroll::scroll_area;

pub const SCROLL: &str = "routines/scroll";
const SHOW_MENU: &str = "routines/show";
const COMPUTER_MENU: &str = "routines/computer";

/// "Routines run while the computer they are on is awake…" under No Routines yet (`emptyHelp`).
pub const EMPTY_HELP: &str = "Routines run while the computer they are on is awake. Closing the lid on battery pauses them.";
/// The empty list in Angelo's Routines tab (`ORCHESTRATOR_HELP`).
pub const ORCHESTRATOR_HELP: &str = "Each Run sends its prompt to Angelo as a new task, on a schedule or when something happens in Linear. Routines run while this computer is awake.";

/// A page's centred column: `mx-auto max-w-[w] px-6 pt-14 pb-10`.
pub fn page_column(key: &str, max: f32, narrow: bool) -> El {
    let column = col().key(key).w_full().pb(40.0);
    if narrow { column.px(12.0).pt(16.0) } else { column.max_w(max).px(24.0).pt(56.0) }
}

/// A page's scroll area holding `column`, centred.
pub fn page_scroll(look: Look, key: &str, column: El) -> El {
    scroll_area(look, key, row().w_full().justify_center().child(column), 0.0).grow(1.0).min_h(0.0).w_full()
}

/// `SectionLabel`.
pub fn section_label(look: Look, words: &str) -> El {
    text(words).font(look.ui(weight(TEXT_12, MEDIUM))).color(look.t.ink3).role("heading").level(2)
}

/// `divide-y divide-line overflow-hidden rounded-card bg-surface shadow-card`.
pub fn card(look: Look, key: &str, rows: Vec<El>) -> El {
    let t = look.t;
    let mut card = col().key(key).w_full().radius(RADIUS_CARD).fill(t.surface).clip_rounded(RADIUS_CARD);
    for (i, r) in rows.into_iter().enumerate() {
        if i > 0 {
            card = card.child(el().h(1.0).w_full().fill(t.line));
        }
        card = card.child(r);
    }
    with_shadows(card, shadow_card(t))
}

/// `InlineError` at 13.
pub fn inline_error(look: Look, key: &str, words: &str) -> El {
    text(words.to_string()).key(key).font(look.ui(weight(TEXT_13, REGULAR))).color(look.t.red_ink).w_full().wrap().role("alert")
}

/// `EmptyState`: the glyph, the title and the help under it.
pub fn empty_state(look: Look, key: &str, icon: Option<&'static rune::Icon>, title: &str, help: Option<&str>) -> El {
    let t = look.t;
    col()
        .key(key)
        .w_full()
        .gap(4.0)
        .center()
        .children(icon.map(|icon| el().mb(4.0).child(icons::glyph(icon, IconSize::S18, t.ink4))))
        .child(text(title.to_string()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
        .children(help.map(|help| text(help.to_string()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).max_w(320.0).wrap()))
}

/// What a computer's problem line says, when it has one (`computerRoutinesProblem`).
fn problem(s: &State, id: &str) -> Option<String> {
    let computers = &s.sidebar.data.computers;
    let name = computers.name_of(id);
    if id != LOCAL && computers.is_offline(id) {
        return Some(format!("{name} is offline. Its Routines are the last copy it sent; you can change them once it's back."));
    }
    let error = s.routines.lists.get(id)?.error()?;
    if id == LOCAL {
        return None;
    }
    if error.contains("Not available on a remote computer") {
        return Some(format!("Update Milagre on {name} to see its Routines."));
    }
    Some(format!("Couldn't read {name}'s Routines: {error}"))
}

fn kept(show: Show, routine: &Routine) -> bool {
    let heartbeat = crate::logic::routines::words::is_heartbeat(routine);
    match show {
        Show::All => true,
        Show::Heartbeats => heartbeat,
        Show::Triggers => !heartbeat,
        Show::Paused => !routine.enabled,
    }
}

/// The remote computers that answered, for the Computer filter.
fn remote_choices(s: &State) -> Vec<String> {
    s.routines.lists.iter().filter(|(id, list)| id.as_str() != LOCAL && list.ok().is_some()).map(|(id, _)| id.clone()).collect()
}

pub fn view(s: &State, look: Look, layer: &mut Layer, narrow: bool) -> El {
    let t = look.t;
    let now = s.routines.now();
    let zone = s.routines.zone();
    let unread = unread_routines(s);
    let remote = remote_choices(s);
    let on_computer = s.routines.on_computer.as_deref().filter(|id| *id == LOCAL || remote.iter().any(|r| r == id));
    let orchestrated = s.routines.orchestrated;
    let all: Vec<&Routine> =
        s.routines.all().into_iter().filter(|r| !orchestrated || r.target == crate::data::routines::Target::Orchestrator).collect();
    let on_each = |id: Option<&str>| all.iter().filter(|r| id.is_none_or(|id| r.computer == id)).count();
    let scoped: Vec<&Routine> = all.iter().copied().filter(|r| on_computer.is_none_or(|id| r.computer == id)).collect();
    let groups = group_routines(&scoped);
    let shown: Vec<&Routine> = scoped.iter().copied().filter(|r| kept(s.routines.show, r)).collect();
    let shown_groups = group_routines(&shown);

    let new = Button::new("routines/new", "New Routine").icon(&icons::PLUS_SIGN).on_press(|s: &mut State, _| s.routine_new()).build(look);
    let mut column = page_column("routines/page", 720.0, narrow).child(
        row()
            .key("routines/header")
            .gap(16.0)
            .center_y()
            .child(text("Routines").font(look.ui(TEXT_22)).color(t.ink).grow(1.0).min_w(0.0).role("heading").level(1))
            .child(new),
    );
    let error = s.routines.error.clone().or_else(|| s.routines.lists.get(LOCAL).and_then(|list| list.error().map(str::to_string)));
    if let Some(error) = error {
        column = column.child(inline_error(look, "routines/error", &error).mt(16.0));
    }
    for id in s.sidebar.data.computers.ids() {
        if let Some(words) = problem(s, &id) {
            column = column.child(
                text(words)
                    .key(format!("routines/problem/{id}"))
                    .font(look.ui(weight(TEXT_13, REGULAR)))
                    .color(t.ink2)
                    .w_full()
                    .wrap()
                    .mt(8.0),
            );
        }
    }
    if !all.is_empty() {
        let counts = [scoped.len(), groups.heartbeats.len(), groups.triggers.len(), groups.paused.len()];
        let picked = Show::ALL.iter().position(|show| *show == s.routines.show).unwrap_or(0);
        let options: Vec<(String, usize)> = Show::ALL.iter().zip(counts).map(|(show, n)| (show.label().to_string(), n)).collect();
        let mut filters = row().key("routines/filters").mt(20.0).gap(8.0).center_y().child(filter(
            s,
            look,
            SHOW_MENU,
            "Show",
            None,
            options,
            picked,
            |s: &mut State, i| s.routines.show = Show::ALL[i],
            layer,
        ));
        if !remote.is_empty() {
            let ids: Vec<Option<String>> =
                std::iter::once(None).chain(std::iter::once(Some(LOCAL.to_string()))).chain(remote.iter().cloned().map(Some)).collect();
            let options = ids
                .iter()
                .map(|id| {
                    let name = id.as_deref().map_or("Every computer".to_string(), |id| s.sidebar.data.computers.name_of(id).to_string());
                    (name, on_each(id.as_deref()))
                })
                .collect();
            let picked = ids.iter().position(|id| id.as_deref() == on_computer).unwrap_or(0);
            filters = filters.child(filter(
                s,
                look,
                COMPUTER_MENU,
                "Computer",
                Some(&icons::LAPTOP),
                options,
                picked,
                move |s: &mut State, i| s.routines.on_computer = ids[i].clone(),
                layer,
            ));
        }
        column = column.child(filters);
    }
    let row_of = |routine: &&Routine, layer: &mut Layer| {
        let computer = (on_computer.is_none() && routine.computer != LOCAL).then(|| {
            let computers = &s.sidebar.data.computers;
            (computers.name_of(&routine.computer), computers.is_offline(&routine.computer))
        });
        let chat_title = |id: &str| super::chat_title(s, id);
        let look_of = RowLook {
            meta: routine_meta(routine, &chat_title, now),
            status: routine_status(routine, now, zone),
            computer: None,
            unread: unread.contains(&routine.id),
        };
        match &computer {
            Some((name, offline)) => routine_row::view(s, look, routine, RowLook { computer: Some((name, *offline)), ..look_of }, layer),
            None => routine_row::view(s, look, routine, look_of, layer),
        }
    };
    let empty = all.is_empty() && !s.routines.lists.values().any(|list| list.loading() && list.unread());
    if empty {
        return page_scroll(
            look,
            SCROLL,
            column.child(col().min_h(200.0).grow(1.0).py(40.0).center().child(empty_state(
                look,
                "routines/empty",
                Some(&icons::TIME_SCHEDULE),
                "No Routines yet",
                Some(if orchestrated { ORCHESTRATOR_HELP } else { EMPTY_HELP }),
            ))),
        );
    }
    let mut groups_col = col().key("routines/groups").mt(20.0).gap(20.0);
    for (name, key, list) in [("Heartbeats", "heartbeats", &shown_groups.heartbeats), ("Triggers", "triggers", &shown_groups.triggers)] {
        if list.is_empty() {
            continue;
        }
        let rows: Vec<El> = list.iter().map(|routine| row_of(routine, layer)).collect();
        groups_col = groups_col.child(col().key(format!("routines/group/{key}")).gap(8.0).child(section_label(look, name)).child(card(
            look,
            &format!("routines/card/{key}"),
            rows,
        )));
    }
    if !all.is_empty() && shown.is_empty() {
        groups_col = groups_col.child(text("None here.").key("routines/none").font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink3));
    }
    page_scroll(look, SCROLL, column.child(groups_col))
}

#[allow(clippy::too_many_arguments)]
fn filter(
    s: &State,
    look: Look,
    key: &'static str,
    label: &str,
    icon: Option<&'static rune::Icon>,
    options: Vec<(String, usize)>,
    picked: usize,
    on_pick: impl Fn(&mut State, usize) + Clone + 'static,
    layer: &mut Layer,
) -> El {
    let value = options.get(picked).map(|(label, _)| label.clone()).unwrap_or_default();
    let open = s.surfaces.is_open(key);
    let mut chip = Chip::new(format!("{key}-value"), value).kind(ChipKind::Field).menu(open);
    if let Some(icon) = icon {
        chip = chip.icon(icon);
    }
    let access: crate::ui::overlay::Access<State> = |s| &mut s.surfaces;
    let width = if key == SHOW_MENU { 200.0 } else { 220.0 };
    let rows = move |mut m: rune_kit::Menu| {
        for (i, (label, count)) in options.into_iter().enumerate() {
            let on_pick = on_pick.clone();
            let item = rune_kit::MenuItem::new(label).key(format!("{key}/{i}")).checked(i == picked).shortcut(count.to_string());
            m = m.item(item.on_select_tx(move |s: &mut State, _| {
                s.surfaces.close();
                on_pick(s, i);
            }));
        }
        m.min_width(width)
    };
    menu(look, Spot::of(&s.surfaces, key, label), chip.build(look), rows, access, layer)
}

/// The top bar's Routines button (`SidebarNav`'s): pressed while Routines is open, with a dot for unread Runs.
pub fn bar_button(s: &State, look: Look) -> El {
    use crate::ui::button::{IconButton, IconSide, Toggle};
    let t = look.t;
    let unread = !unread_routines(s).is_empty();
    let label = if unread { "Routines, unread Runs" } else { "Routines" };
    let button = IconButton::new("bar/routines", &icons::TIME_SCHEDULE, label)
        .size(IconSide::S32)
        .tooltip("Routines")
        .toggle(if s.routines.open { Toggle::On } else { Toggle::Off })
        .on_press(|s: &mut State, _| s.toggle_routines())
        .build(look);
    el().key("bar/routines-wrap").child(button).children(unread.then(|| {
        el().key("bar/routines-unread").absolute(18.0, 2.0).size(12.0, 12.0).radius(6.0).fill(t.accent).border(2.0, t.canvas).a11y_hidden()
    }))
}
