use rune::{Color, Key, KeyEvent, Mods, Runtime};

use super::editor::INPUT;
use super::*;
use crate::app::State;
use crate::data::{Action, FixtureSource, Recorder};
use crate::test_support::window;
use crate::theme::metrics::RADIUS_WINDOW;

fn runtime(change: impl FnOnce(&mut State)) -> (Runtime<State>, Recorder) {
    let fixture = FixtureSource::new();
    let recorder = fixture.recorder().clone();
    let mut state = State::on_fixture(fixture);
    change(&mut state);
    let mut rt = window(state);
    rt.update(|_, tx| tx.focus(INPUT, true));
    rt.frame(0.0);
    (rt, recorder)
}

fn press(rt: &mut Runtime<State>, key: Key) {
    rt.key(KeyEvent { key, mods: Mods::default() });
    rt.frame(0.0);
}

fn type_text(rt: &mut Runtime<State>, text: &str) {
    for c in text.chars() {
        press(rt, Key::Text(c.to_string()));
    }
    rt.frame(1.0);
}

fn click(rt: &mut Runtime<State>, key: &str) {
    let (x, y) = rt.find(key).unwrap_or_else(|| panic!("{key} is not drawn"));
    rt.pointer_move(x, y);
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(0.0);
}

fn sent(recorder: &Recorder) -> usize {
    recorder.actions().into_iter().filter(|action| matches!(action, Action::Send { .. })).count()
}

fn rect(rt: &Runtime<State>, key: &str) -> [f32; 4] {
    rt.presented(key).unwrap_or_else(|| panic!("{key} is not drawn")).0
}

fn fill(rt: &Runtime<State>, key: &str) -> Color {
    rt.elements().into_iter().find(|e| e.key.as_deref() == Some(key)).unwrap_or_else(|| panic!("{key} is not drawn")).fill
}

fn highlighted(rt: &Runtime<State>) -> Vec<usize> {
    let (_, rows) = rt.state.composer.open_menu().expect("an open menu");
    let [_, top, _, height] = rect(rt, super::menu_view::HIGHLIGHT);
    (0..rows.len())
        .filter(|i| {
            let [_, y, _, h] = rect(rt, &format!("composer/menu/row/{i}"));
            (y - top).abs() < 0.5 && (h - height).abs() < 0.5
        })
        .collect()
}

fn mention(rt: &Runtime<State>, i: usize) -> String {
    let (_, rows) = rt.state.composer.open_menu().expect("an open menu");
    format!("{} ", rows[i].pick.mention())
}

#[test]
fn at_opens_the_menu_and_a_pick_becomes_a_pill() {
    let (mut rt, recorder) = runtime(|_| {});
    type_text(&mut rt, "@app.rs");
    assert!(rt.find("composer/menu").is_some(), "the @ menu");
    let (_, rows) = rt.state.composer.open_menu().expect("rows");
    assert_eq!(rows[0].desc, "src/app.rs");
    press(&mut rt, Key::Enter);
    let c = &rt.state.composer;
    assert_eq!(c.edit.pills().count(), 1);
    assert_eq!(c.prompt(), "@src/app.rs ");
    assert!(rt.find("composer/menu").is_none(), "the pick closes the menu");
    assert_eq!(sent(&recorder), 0, "Enter picked, it didn't send");
}

#[test]
fn the_first_row_is_selected_as_soon_as_the_menu_opens_and_tab_picks_it() {
    let (mut rt, _) = runtime(|_| {});
    type_text(&mut rt, "@src/");
    assert_eq!(rt.state.composer.menu_selected(), Some(0));
    assert_eq!(highlighted(&rt), [0], "the first row shows selected before any arrow or pointer");
    let first = mention(&rt, 0);
    press(&mut rt, Key::Tab);
    assert_eq!(rt.state.composer.prompt(), first);
}

#[test]
fn arrows_wrap_at_both_ends_and_escape_closes_the_menu() {
    let (mut rt, _) = runtime(|_| {});
    type_text(&mut rt, "@src/");
    let (_, rows) = rt.state.composer.open_menu().expect("rows");
    press(&mut rt, Key::Up);
    assert_eq!(rt.state.composer.menu_selected(), Some(rows.len() - 1), "Up from the first row wraps to the last");
    press(&mut rt, Key::Down);
    assert_eq!(rt.state.composer.menu_selected(), Some(0), "Down from the last row wraps to the first");
    press(&mut rt, Key::Down);
    assert_eq!(rt.state.composer.menu_selected(), Some(1));
    press(&mut rt, Key::Escape);
    assert!(rt.state.composer.open_menu().is_none());
    assert!(rt.find("composer/menu").is_none());
    assert_eq!(rt.state.composer.edit.text, "@src/", "Escape keeps the text");
}

#[test]
fn the_selection_stays_on_its_row_when_a_result_arrives_above_it() {
    let (mut rt, _) = runtime(|_| {});
    type_text(&mut rt, "@src/");
    press(&mut rt, Key::Down);
    let chosen = mention(&rt, 1);
    rt.update(|s, _| s.composer.files.insert(0, "src/aardvark.rs".into()));
    rt.frame(1.0);
    assert_eq!(rt.state.composer.menu_selected(), Some(2), "the chosen row moved down one");
    press(&mut rt, Key::Enter);
    assert_eq!(rt.state.composer.prompt(), chosen);
}

#[test]
fn a_new_query_starts_at_the_first_row_again() {
    let (mut rt, _) = runtime(|_| {});
    type_text(&mut rt, "@src/");
    press(&mut rt, Key::Down);
    type_text(&mut rt, "a");
    assert_eq!(rt.state.composer.menu_selected(), Some(0));
    assert_eq!(highlighted(&rt), [0]);
}

#[test]
fn the_pointer_moves_the_selection_and_leaving_the_menu_keeps_it() {
    let (mut rt, _) = runtime(|_| {});
    type_text(&mut rt, "@src/");
    let (x, y) = rt.find("composer/menu/row/2").expect("a third row");
    rt.pointer_move(x, y);
    rt.frame(1.0);
    assert_eq!(highlighted(&rt), [2]);
    let [_, top, _, _] = rect(&rt, "composer/menu");
    rt.pointer_move(x, top - 40.0);
    rt.frame(1.0);
    assert_eq!(highlighted(&rt), [2], "the selection stays where the pointer left it");
    let chosen = mention(&rt, 2);
    press(&mut rt, Key::Enter);
    assert_eq!(rt.state.composer.prompt(), chosen);
}

#[test]
fn the_highlight_moves_to_the_next_row_at_once() {
    let (mut rt, _) = runtime(|_| {});
    type_text(&mut rt, "@src/");
    let to = rect(&rt, "composer/menu/row/1")[1];
    assert_eq!(fill(&rt, super::menu_view::HIGHLIGHT), rt.state.look(true).t.hover2);
    assert_eq!(fill(&rt, "composer/menu/row/1"), Color::TRANSPARENT, "rows draw no fill of their own");
    rt.key(KeyEvent { key: Key::Down, mods: Mods::default() });
    rt.frame(0.0);
    assert_eq!(rect(&rt, super::menu_view::HIGHLIGHT)[1], to);
    assert_eq!(highlighted(&rt), [1]);
}

#[test]
fn slash_says_loading_skills_until_they_land() {
    let fixture = FixtureSource::new();
    fixture.hold_skills(true);
    let held = fixture.clone();
    let mut state = State::on_fixture(fixture);
    state.reload_composer();
    let mut rt = window(state);
    rt.update(|_, tx| tx.focus(INPUT, true));
    rt.frame(0.0);
    type_text(&mut rt, "/tl");
    let tree = format!("{:?}", rt.accessibility_tree());
    assert!(tree.contains("Loading skills…"), "{tree}");
    rt.update(|s, _| assert!(!super::poll(s), "nothing lands while the host hasn't answered"));
    held.hold_skills(false);
    rt.update(|s, _| assert!(super::poll(s)));
    rt.frame(1.0);
    let (_, rows) = rt.state.composer.open_menu().expect("the / menu");
    assert_eq!(rows[0].name, "/tldr");
    assert!(rt.find("composer/menu/empty").is_none());
}

#[test]
fn slash_without_a_match_says_so_once_skills_are_read() {
    let (mut rt, _) = runtime(|_| {});
    type_text(&mut rt, "/zzz");
    let tree = format!("{:?}", rt.accessibility_tree());
    assert!(tree.contains("No matches for \\\"zzz\\\""), "{tree}");
    assert!(!tree.contains("Loading skills"));
}

#[test]
fn a_click_on_a_row_picks_it() {
    let (mut rt, _) = runtime(|_| {});
    type_text(&mut rt, "@src/");
    let chosen = mention(&rt, 1);
    click(&mut rt, "composer/menu/row/1");
    assert_eq!(rt.state.composer.prompt(), chosen);
}

#[test]
fn slash_lists_milagre_commands_and_skills_on_one_line_each() {
    let (mut rt, _) = runtime(|_| {});
    type_text(&mut rt, "/");
    let (token, rows) = rt.state.composer.open_menu().expect("the / menu");
    assert_eq!(token.kind, MenuKind::Slash);
    assert_eq!(rows[0].name, "/btw");
    assert!(rows.iter().all(|row| row.name != "/storage" && row.name != "/undo"));
    let names: Vec<&str> = rows.iter().map(|row| row.name.as_str()).collect();
    for name in ["/plan", "/review", "/tldr", "/frontend-design", "/review-pr"] {
        assert!(names.contains(&name), "{name} in {names:?}");
    }
    let tree = format!("{:?}", rt.accessibility_tree());
    for gone in ["MILAGRE SKILLS", "WORKSPACE SKILLS", "USER SKILLS", "Type to search commands"] {
        assert!(!tree.contains(gone), "{gone} is drawn");
    }
    type_text(&mut rt, "tld");
    press(&mut rt, Key::Tab);
    assert_eq!(rt.state.composer.edit.pills().count(), 1);
    assert_eq!(rt.state.composer.prompt(), "/tldr ");
}

#[test]
fn the_at_menu_offers_paradise_and_the_browser() {
    let (mut rt, _) = runtime(|_| {});
    type_text(&mut rt, "@");
    let (_, rows) = rt.state.composer.open_menu().expect("the @ menu");
    assert_eq!(rows[0].name, "Paradise");
    assert_eq!(rows[1].name, "Browser");
    type_text(&mut rt, "bro");
    press(&mut rt, Key::Enter);
    assert_eq!(rt.state.composer.prompt(), "@Browser ");
}

#[test]
fn the_tray_sits_behind_the_solid_card() {
    let (mut rt, _) = runtime(|_| {});
    type_text(&mut rt, "@src/");
    let card = rect(&rt, "composer");
    let menu = rect(&rt, "composer/menu");
    assert_eq!(menu[0], card[0] + 20.0, "20 in from the card's left");
    assert_eq!(menu[2], card[2] - 40.0, "and from its right");
    assert_eq!(menu[1] + menu[3], card[1] + RADIUS_WINDOW, "its foot tucked under the card's top");
    assert_eq!(fill(&rt, "composer").a, 1.0, "the card is solid over the tray");
}

#[test]
fn the_new_chat_menu_floats_over_the_ledge() {
    let (mut rt, _) = runtime(|s| s.composer_open_new_chat());
    rt.update(|_, tx| tx.focus(INPUT, true));
    rt.frame(1.0);
    let rest = rect(&rt, "new-chat/ledge");
    type_text(&mut rt, "@");
    let ledge = rect(&rt, "new-chat/ledge");
    let card = rect(&rt, "composer");
    let menu = rect(&rt, "composer/menu");
    assert_eq!(menu[0], card[0] + 20.0);
    assert_eq!(menu[2], card[2] - 40.0);
    assert_eq!(menu[1] + menu[3], card[1], "its foot rests on the composer's top edge");
    assert_eq!(ledge[1], rest[1], "the suggestions float over the ledge instead of moving it");
    assert!(rect(&rt, "composer/menu/list")[3] <= 192.0, "the new-Chat list is at most 12rem");
}

#[test]
fn the_update_pill_over_the_composer_hides_while_the_menu_is_open() {
    let (mut rt, _) = runtime(crate::notices::scenes::update_pill);
    assert!(rt.find("update/notice").is_some());
    type_text(&mut rt, "@src/");
    assert!(rt.find("update/notice").is_none());
    press(&mut rt, Key::Escape);
    rt.frame(1.0);
    assert!(rt.find("update/notice").is_some());
}

#[test]
fn a_press_outside_closes_the_new_chat_menu_but_a_row_still_picks() {
    let (mut rt, _) = runtime(|s| s.composer_open_new_chat());
    type_text(&mut rt, "@");
    assert!(rt.find("composer/menu").is_some());
    click(&mut rt, "composer/menu/row/0");
    assert!(rt.find("composer/menu").is_none(), "a pick closes it");
    assert!(rt.state.composer.edit.text.len() > 1, "and put a row in the prompt");
    rt.update(|s, tx| {
        let (edit, known) = s.composer.edit_known();
        super::prompt::replace_all(edit, "@sr", known);
        s.composer_changed();
        tx.focus(INPUT, true);
    });
    rt.frame(1.0);
    assert!(rt.find("composer/menu").is_some());
    click(&mut rt, "new-chat/dismiss");
    rt.frame(1.0);
    assert!(rt.find("composer/menu").is_none(), "a press on the screen outside closes the suggestions");
}
