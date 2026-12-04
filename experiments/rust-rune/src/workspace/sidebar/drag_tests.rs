use rune::{Key, KeyEvent, Mods};

use super::drag::zone_at;
use super::links::{LinkOverlay, PickMode};
use super::tests::{OTHER, PINNED, PLAIN, REMOTE, Run, cmd, plain};

fn cmd_key(key: Key) -> KeyEvent {
    KeyEvent { key, mods: Mods { cmd: true, ..Mods::default() } }
}
use crate::data::HostWrite;
use crate::logic::lists::order::DropZone;

fn space() -> KeyEvent {
    KeyEvent { key: Key::Text(" ".into()), mods: Mods::default() }
}

fn rect(run: &Run, key: &str) -> [f32; 4] {
    run.rt.presented(key).unwrap_or_else(|| panic!("{key} is not drawn")).0
}

fn drag(run: &mut Run, from: &str, onto: &str, fraction: f32) {
    let (x, y) = run.at(from);
    let target = rect(run, onto);
    let (tx, ty) = (target[0] + target[2] / 2.0, target[1] + target[3] * fraction);
    run.rt.pointer_move(x, y);
    run.rt.pointer_down(x, y);
    run.frame();
    for step in 1..=8 {
        let f = step as f32 / 8.0;
        run.rt.pointer_move(x + (tx - x) * f, y + (ty - y) * f);
        run.frame();
    }
    run.rt.pointer_up(tx, ty);
    run.settle();
}

#[test]
fn zones_split_a_row_in_thirds_or_halves() {
    assert_eq!(zone_at(0.1, true), DropZone::Before);
    assert_eq!(zone_at(0.5, true), DropZone::On);
    assert_eq!(zone_at(0.9, true), DropZone::After);
    assert_eq!(zone_at(0.4, false), DropZone::Before);
    assert_eq!(zone_at(0.6, false), DropZone::After);
}

#[test]
fn dragging_a_pinned_row_above_another_reorders_the_pins() {
    let mut run = Run::new();
    assert_eq!(&run.keys()[..2], [PINNED, super::tests::SECOND_PIN]);
    drag(&mut run, super::tests::SECOND_PIN, PINNED, 0.1);
    assert_eq!(&run.keys()[..2], [super::tests::SECOND_PIN, PINNED]);
    assert!(matches!(run.writes().last(), Some(HostWrite::Pin { chat, order: Some(_) }) if chat == super::tests::SECOND_PIN));
    assert!(run.read(|s| s.sidebar.drag.is_none()));
}

#[test]
fn dropping_a_chat_between_the_pins_pins_it_there() {
    let mut run = Run::new();
    drag(&mut run, PLAIN, super::tests::SECOND_PIN, 0.1);
    assert_eq!(&run.keys()[..3], [PINNED, PLAIN, super::tests::SECOND_PIN]);
    assert!(run.shown("sidebar/toast"));
    run.key(cmd('z', false));
    assert_eq!(run.writes().last(), Some(&HostWrite::Pin { chat: PLAIN.into(), order: None }));
    assert!(run.read(|s| s.sidebar.pin_of(PLAIN).is_none()));
}

#[test]
fn a_pinned_row_dropped_on_the_chats_unpins() {
    let mut run = Run::new();
    drag(&mut run, PINNED, OTHER, 0.9);
    assert_eq!(run.writes().last(), Some(&HostWrite::Pin { chat: PINNED.into(), order: None }));
}

#[test]
fn the_drag_marks_its_target_while_over_it() {
    let mut run = Run::new();
    let (x, y) = run.at(super::tests::SECOND_PIN);
    let target = rect(&run, PINNED);
    run.rt.pointer_move(x, y);
    run.rt.pointer_down(x, y);
    run.frame();
    for step in 1..=6 {
        run.rt.pointer_move(x, y + (target[1] + 4.0 - y) * step as f32 / 6.0);
        run.frame();
    }
    assert!(run.rt.is_app_dragging());
    assert!(run.shown("sidebar/drop-line"));
    run.rt.pointer_move(x, target[1] + target[3] / 2.0);
    run.settle();
    assert!(run.shown("sidebar/drop-target"));
    run.rt.key(plain(Key::Escape));
    run.rt.pointer_up(x, target[1] + target[3] / 2.0);
    run.settle();
    assert!(run.read(|s| s.sidebar.drag.is_none()));
}

#[test]
fn dropping_on_a_rows_middle_opens_create_link() {
    let mut run = Run::new();
    drag(&mut run, PLAIN, OTHER, 0.5);
    assert!(run.shown("sidebar/link-popover"));
    assert!(run.shown("sidebar/link-confirm"));
    assert!(run.read(|s| matches!(&s.sidebar.links_open, Some(LinkOverlay::Ask { allow: false, .. }))), "Always allow starts off");
    run.press("sidebar/link-confirm");
    let writes = run.writes();
    assert!(matches!(writes.last(), Some(HostWrite::AddLink { .. })), "{writes:?}");
    assert!(!run.shown("sidebar/link-popover"));
    assert_eq!(run.read(|s| s.sidebar.data.links.len()), 1);
    run.key(cmd('z', false));
    assert!(matches!(run.writes().last(), Some(HostWrite::RemoveLink { .. })));
    assert_eq!(run.read(|s| s.sidebar.data.links.len()), 0);
}

#[test]
fn create_link_grants_and_asks_when_told_to() {
    let mut run = Run::new();
    run.act(|s, _| s.sidebar_ask_link(PLAIN, OTHER, 120.0));
    run.press("sidebar/link-allow");
    run.press("sidebar/link-ask");
    run.key(plain(Key::Text("check the logs".into())));
    assert!(run.shown_text("Create Link and ask"));
    run.press("sidebar/link-confirm");
    let writes = run.writes();
    assert!(writes.iter().any(|write| matches!(write, HostWrite::GrantDelegations { chat, .. } if chat == PLAIN)), "{writes:?}");
    assert!(
        writes
            .iter()
            .any(|write| matches!(write, HostWrite::AskChat { chat, prompt, .. } if chat == PLAIN && prompt.contains("check the logs"))),
        "{writes:?}"
    );
}

#[test]
fn cancel_or_escape_closes_the_link_popover_and_command_return_creates() {
    let mut run = Run::new();
    run.act(|s, _| s.sidebar_ask_link(PLAIN, OTHER, 120.0));
    run.press("sidebar/link-cancel");
    assert!(run.read(|s| s.sidebar.links_open.is_none()));
    run.act(|s, _| s.sidebar_ask_link(PLAIN, OTHER, 120.0));
    run.key(plain(Key::Escape));
    assert!(run.read(|s| s.sidebar.links_open.is_none()));
    assert!(!run.writes().iter().any(|write| matches!(write, HostWrite::AddLink { .. })));
    run.act(|s, _| s.sidebar_ask_link(PLAIN, OTHER, 120.0));
    run.key(cmd_key(Key::Enter));
    assert!(matches!(run.writes().last(), Some(HostWrite::AddLink { .. })));
}

#[test]
fn link_with_searches_and_the_arrows_pick() {
    let mut run = Run::new();
    run.act(|s, _| s.sidebar_pick_link(PLAIN, PickMode::Link, 120.0));
    assert!(run.shown("sidebar/link-search"));
    let count = run.read(|s| match &s.sidebar.links_open {
        Some(LinkOverlay::Pick { entries, .. }) => entries.iter().filter(|entry| entry.problem.is_none()).count(),
        _ => 0,
    });
    assert!(count > 1, "{count}");
    run.key(plain(Key::Text("zzzz no such chat".into())));
    assert!(run.shown_text("No chats match."));
    run.act(|s, _| {
        if let Some(LinkOverlay::Pick { query, .. }) = &mut s.sidebar.links_open {
            **query = rune::TextEdit::new("");
        }
    });
    run.key(plain(Key::Down));
    let second = run.read(|s| match &s.sidebar.links_open {
        Some(LinkOverlay::Pick { entries, query, active, .. }) => {
            super::links::active_entry(entries, &query.text, *active).map(|e| e.key.clone())
        }
        _ => None,
    });
    assert!(run.read(|s| matches!(&s.sidebar.links_open, Some(LinkOverlay::Pick { active: 1, .. }))));
    run.key(plain(Key::Enter));
    let target = run.read(|s| match &s.sidebar.links_open {
        Some(LinkOverlay::Ask { target, .. }) => Some(target.key.clone()),
        _ => None,
    });
    assert_eq!(target, second);
}

#[test]
fn remove_link_with_and_no_links_say_so() {
    let mut run = Run::new();
    run.act(|s, _| s.sidebar_pick_link(PLAIN, PickMode::Remove, 120.0));
    assert!(!run.shown("sidebar/link-search"));
    assert!(run.shown_text("No Links."));
}

#[test]
fn link_with_picks_a_chat_and_remove_link_takes_it_away() {
    let mut run = Run::new();
    run.open_menu(PLAIN);
    run.press("menu/link-with");
    assert!(run.shown("sidebar/link-picker"));
    let first = run.read(|s| match &s.sidebar.links_open {
        Some(LinkOverlay::Pick { mode: PickMode::Link, entries, .. }) => entries.first().map(|entry| entry.key.clone()),
        _ => None,
    });
    assert!(first.is_some());
    run.press("sidebar/link-pick/0");
    assert!(run.shown("sidebar/link-popover"));
    run.press("sidebar/link-confirm");
    assert_eq!(run.read(|s| s.sidebar.data.links.len()), 1);

    run.open_menu(PLAIN);
    assert!(run.shown("menu/remove-link"));
    run.press("menu/remove-link");
    assert!(run.shown("sidebar/link-pick/0"));
    run.press("sidebar/link-pick/0");
    assert!(matches!(run.writes().last(), Some(HostWrite::RemoveLink { .. })));
    assert_eq!(run.read(|s| s.sidebar.data.links.len()), 0);
    run.key(cmd('z', false));
    assert!(matches!(run.writes().last(), Some(HostWrite::RestoreLink { .. })));
    assert_eq!(run.read(|s| s.sidebar.data.links.len()), 1);
}

#[test]
fn a_remote_chat_cannot_be_linked() {
    let mut run = Run::new();
    assert!(run.read(|s| s.sidebar_link_end(REMOTE).is_none()));
    drag(&mut run, PLAIN, REMOTE, 0.5);
    assert!(run.read(|s| s.sidebar.links_open.is_none()));
}

#[test]
fn the_keyboard_moves_a_pinned_row_and_says_where() {
    let mut run = Run::new();
    run.act(|_, tx| tx.focus(super::tests::SECOND_PIN, true));
    run.key(space());
    let said = run.read(|s| s.sidebar.announcement.clone());
    assert!(said.starts_with("Picked up Relay Durable Object backoff."), "{said}");
    run.key(plain(Key::Down));
    assert_eq!(run.read(|s| s.sidebar.announcement.clone()), "Pinned, position 1 of 2");
    run.key(space());
    assert_eq!(run.read(|s| s.sidebar.announcement.clone()), "Dropped. Pinned, position 1 of 2");
    assert_eq!(&run.keys()[..2], [super::tests::SECOND_PIN, PINNED]);
}

#[test]
fn escape_calls_the_keyboard_drag_off() {
    let mut run = Run::new();
    run.act(|_, tx| tx.focus(PINNED, true));
    run.key(space());
    run.key(plain(Key::Down));
    run.key(plain(Key::Escape));
    assert_eq!(run.read(|s| s.sidebar.announcement.clone()), "Cancelled");
    assert!(run.read(|s| s.sidebar.drag.is_none()));
    assert!(!run.writes().iter().any(|write| matches!(write, HostWrite::Pin { .. })));
}

#[test]
fn space_on_an_unpinned_row_is_not_a_drag() {
    let mut run = Run::new();
    run.act(|_, tx| tx.focus(PLAIN, true));
    run.key(space());
    assert!(run.read(|s| s.sidebar.drag.is_none()));
}

#[test]
fn with_nothing_pinned_a_drag_shows_the_pin_zone_and_a_drop_there_pins() {
    let mut run = Run::new();
    run.act(|s, _| {
        s.sidebar_pin_at(PINNED, None);
        s.sidebar_pin_at(super::tests::SECOND_PIN, None);
    });
    assert!(!run.shown(super::drag::PIN_ZONE));
    let first = PINNED.to_owned();
    let (x, y) = run.at(&first);
    run.rt.pointer_move(x, y);
    run.rt.pointer_down(x, y);
    run.frame();
    run.rt.pointer_move(x, y + 12.0);
    run.frame();
    run.settle();
    assert!(run.shown(super::drag::PIN_ZONE), "the zone shows while dragging");
    let zone = rect(&run, super::drag::PIN_ZONE);
    let (tx, ty) = (zone[0] + zone[2] / 2.0, zone[1] + zone[3] / 2.0);
    for step in 1..=8 {
        let f = step as f32 / 8.0;
        run.rt.pointer_move(x + (tx - x) * f, y + 12.0 + (ty - y - 12.0) * f);
        run.frame();
    }
    run.rt.pointer_up(tx, ty);
    run.settle();
    assert!(matches!(run.writes().last(), Some(HostWrite::Pin { chat, order: Some(_) }) if *chat == first));
    assert!(!run.shown(super::drag::PIN_ZONE));
}
