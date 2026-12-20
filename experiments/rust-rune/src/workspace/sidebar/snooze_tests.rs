use super::tests::{CHILD, PARENT, PLAIN, Run};
use crate::data::{ChatPatch, HostWrite};

fn snoozed_keys(run: &mut Run) -> Vec<String> {
    run.read(|s| s.sidebar.lists.snoozed.iter().map(|row| row.key.clone()).collect())
}

fn snooze(run: &mut Run, key: &'static str, minutes: i64) {
    run.act(move |s, _| {
        let now = s.sidebar_clock();
        s.sidebar_snooze(key, now + minutes * 60_000);
    });
}

#[test]
fn a_snoozed_chat_leaves_the_list_for_the_snoozed_section_and_wakes_from_it() {
    let mut run = Run::new();
    assert!(!run.shown("sidebar/snoozed"));
    snooze(&mut run, PLAIN, 95);
    assert!(!run.keys().contains(&PLAIN.to_string()));
    assert_eq!(snoozed_keys(&mut run), [PLAIN]);
    assert!(run.shown("sidebar/snoozed"));
    assert!(matches!(
        run.writes().last(),
        Some(HostWrite::PatchChat { chat, patch: ChatPatch::SnoozedUntil(Some(_)) }) if chat == PLAIN
    ));
    run.press(&format!("sidebar/wake/{PLAIN}"));
    assert!(run.keys().contains(&PLAIN.to_string()));
    assert!(snoozed_keys(&mut run).is_empty());
    assert_eq!(run.writes().last(), Some(&HostWrite::PatchChat { chat: PLAIN.into(), patch: ChatPatch::SnoozedUntil(None) }));
}

#[test]
fn a_snoozed_chat_takes_its_subchats_with_it_and_they_come_back_together() {
    let mut run = Run::new();
    run.apart(CHILD);
    run.act(|s, _| s.sidebar_set_grouping(super::list::Grouping::Project));
    snooze(&mut run, PARENT, 300);
    let keys = run.keys();
    assert!(!keys.contains(&PARENT.to_string()) && !keys.contains(&CHILD.to_string()));
    assert_eq!(snoozed_keys(&mut run), [PARENT], "its Subchats sleep inside it rather than beside it");
    run.act(|s, _| s.sidebar_wake(PARENT));
    run.act(|s, _| s.sidebar.refresh());
    assert!(run.keys().contains(&PARENT.to_string()));
}

#[test]
fn the_snoozed_section_lists_the_one_waking_soonest_first_and_folds() {
    let mut run = Run::new();
    snooze(&mut run, PLAIN, 600);
    snooze(&mut run, super::tests::PINNED, 90);
    assert_eq!(snoozed_keys(&mut run), [super::tests::PINNED, PLAIN]);
    assert!(run.shown(&format!("sidebar/wake/{PLAIN}")));
    run.press("sidebar/snoozed");
    assert!(!run.shown(&format!("sidebar/wake/{PLAIN}")));
    assert!(!run.read(|s| s.sidebar.snoozed_open));
}

#[test]
fn undo_wakes_a_snoozed_chat_and_redo_snoozes_it_again() {
    let mut run = Run::new();
    snooze(&mut run, PLAIN, 95);
    run.act(|s, _| {
        s.sidebar_undo();
    });
    assert!(snoozed_keys(&mut run).is_empty());
    run.act(|s, _| {
        s.sidebar_redo();
    });
    assert_eq!(snoozed_keys(&mut run), [PLAIN]);
}

#[test]
fn the_row_menu_offers_snooze_and_a_snoozed_rows_menu_offers_wake() {
    let mut run = Run::new();
    run.open_menu(PLAIN);
    assert!(run.shown("menu/snooze"));
    assert!(!run.shown("menu/wake"));
    run.act(|s, _| s.sidebar_close_menu());
    snooze(&mut run, PLAIN, 95);
    run.act(|s, _| s.sidebar_open_menu(PLAIN, rune::PointerPress { x: 100.0, y: 300.0 }));
    run.settle();
    assert!(run.shown("menu/wake"));
    assert!(!run.shown("menu/snooze"));
    assert!(!run.shown("menu/rename"));
}

#[test]
fn the_snooze_button_opens_the_options_and_a_choice_snoozes_the_chat() {
    let mut run = Run::new();
    run.press(&format!("sidebar/snooze/{PLAIN}"));
    assert!(run.read(|s| s.sidebar.snooze_menu.is_some()), "the press opened the menu");
    let choice = format!("{}/after:60", super::snooze::SNOOZE_MENU);
    assert!(run.shown(&choice));
    run.press(&choice);
    assert_eq!(snoozed_keys(&mut run), [PLAIN]);
    assert!(run.read(|s| s.sidebar.snooze_menu.is_none()));
}

#[test]
fn without_options_the_button_snoozes_for_the_settings_duration() {
    let mut run = Run::new();
    run.act(|s, _| s.settings_change(|store| store.snooze_presets.clear()));
    run.press(&format!("sidebar/snooze/{PLAIN}"));
    assert_eq!(snoozed_keys(&mut run), [PLAIN]);
    let until = run.read(|s| s.sidebar.lists.snoozed[0].snoozed_until).unwrap_or(0);
    let now = run.read(|s| s.sidebar_clock());
    assert!((until - now - 60 * 60_000).abs() < 2_000, "an hour from now");
}
