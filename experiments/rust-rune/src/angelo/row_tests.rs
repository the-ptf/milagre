use rune::{App, Env, Key, KeyEvent, Mods, Runtime};

use super::row::{KEY, RAIL, WAITING};
use crate::app::{State, WINDOW_SIZE, spec};
use crate::data::fixture::{FixtureSource, NOW};
use crate::test_support::{click, rect};

fn runtime(fixture: &FixtureSource) -> Runtime<State> {
    let source = fixture.clone();
    let mut rt = App::new(spec()).headless_runtime(WINDOW_SIZE, Env::new(true, 2.0));
    rt.update(move |s, _| {
        *s = State::on_fixture(source);
        s.angelo.clock = Some(NOW);
    });
    rt.frame(0.0);
    rt.frame(0.5);
    rt
}

fn key(rt: &mut Runtime<State>, key: Key, at: f64) {
    rt.key(KeyEvent { key, mods: Mods::default() });
    rt.frame(at);
}

fn centre(r: [f32; 4]) -> (f32, f32) {
    (r[0] + r[2] / 2.0, r[1] + r[3] / 2.0)
}

#[test]
fn the_row_names_angelo_counts_what_waits_and_opens_the_page() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    let name = rt.state.angelo.snapshot.name.clone();
    assert!(rt.find(KEY).is_some(), "the row shows while Angelo is on");
    let tree = format!("{:?}", rt.accessibility_tree());
    assert!(tree.contains(&name), "{tree}");
    let (running, waiting) = super::tasks::board_counts(&rt.state.angelo_cards());
    assert!(waiting > 1, "the fixture has tasks waiting");
    assert!(rt.find(&format!("{KEY}/needs")).is_some(), "the pill shows while tasks wait");
    assert!(tree.contains(&format!("{waiting} need you")), "{tree}");
    assert!(rt.find(&format!("{KEY}/bubble")).is_some());
    assert_eq!(rt.find(&format!("{KEY}/running")).is_some(), running > 0);
    click(&mut rt, KEY);
    assert!(rt.state.angelo.open, "the row opens Angelo's page");
    assert!(rt.state.angelo.pane.is_none());
}

#[test]
fn resting_on_the_row_opens_the_waiting_panel_and_leaving_closes_it() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    let (x, y) = centre(rect(&rt, KEY));
    rt.pointer_move(x, y);
    rt.frame(0.1);
    assert!(rt.find(WAITING).is_none(), "it waits 160 ms");
    rt.frame(0.15);
    assert!(rt.state.angelo.waiting);
    let panel = rect(&rt, WAITING);
    let row = rect(&rt, KEY);
    assert!(panel[0] >= row[0] + row[2] + 8.0 - 0.5, "beside the sidebar: {panel:?} {row:?}");
    assert_eq!(panel[2], 360.0);
    assert!(rt.find(&format!("{WAITING}/header")).is_some());
    rt.pointer_move(900.0, 700.0);
    rt.frame(0.2);
    assert!(rt.state.angelo.waiting, "it lingers 350 ms");
    rt.frame(0.25);
    assert!(!rt.state.angelo.waiting);
}

#[test]
fn the_waiting_panel_pages_with_arrows_and_closes_on_escape() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.update(|s, _| s.angelo.waiting = true);
    rt.frame(0.6);
    let first = rt.state.angelo_queue().card().map(|card| card.id.clone());
    assert!(rt.find(&format!("{WAITING}/position")).is_some());
    key(&mut rt, Key::Right, 0.7);
    let second = rt.state.angelo_queue().card().map(|card| card.id.clone());
    assert_ne!(first, second);
    key(&mut rt, Key::Left, 0.8);
    assert_eq!(rt.state.angelo_queue().card().map(|card| card.id.clone()), first);
    key(&mut rt, Key::Escape, 0.9);
    assert!(!rt.state.angelo.waiting);
    assert!(rt.find(WAITING).is_none());
}

#[test]
fn rename_from_the_menu_saves_the_new_name() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    let (x, y) = centre(rect(&rt, KEY));
    rt.secondary_down(x, y);
    rt.secondary_up(x, y);
    rt.frame(0.6);
    click(&mut rt, "angelo/menu/rename");
    assert!(rt.find(super::row::RENAME).is_some(), "the row turns into a field");
    rt.update(|s, _| {
        if let Some(edit) = s.angelo.rename.as_mut() {
            *edit = rune::TextEdit::new("Bento".to_string());
        }
    });
    rt.frame(1.1);
    key(&mut rt, Key::Enter, 1.2);
    let saved = fixture.settings_host().calls_of("orchestrator:settings:save");
    assert_eq!(saved.last().map(|call| call.args[0]["name"].clone()), Some(serde_json::json!("Bento")));
    rt.frame(1.5);
    assert_eq!(rt.state.angelo.snapshot.name, "Bento");
    assert!(rt.state.angelo.rename.is_none());
}

#[test]
fn the_collapsed_sidebar_shows_the_mascot_as_a_rail_tile() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.update(|s, _| s.toggle_sidebar());
    rt.frame(1.0);
    assert!(rt.find(KEY).is_none());
    assert!(rt.find(RAIL).is_some());
    click(&mut rt, RAIL);
    assert!(rt.state.angelo.open);
}

#[test]
fn the_shortcut_opens_the_quick_box_and_closes_it_once_angelo_has_the_task() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.update(|s, tx| assert!(super::quick::shortcut(s, tx)));
    rt.frame(0.6);
    assert!(rt.find(super::quick::KEY).is_some());
    assert!(rt.find("angelo/quick/hints").is_some());
    rt.update(|s, _| {
        if let Some(quick) = s.angelo.quick.as_mut() {
            quick.edit = rune::TextEdit::new("Bump the parser".to_string());
        }
    });
    rt.frame(0.7);
    key(&mut rt, Key::Enter, 0.8);
    let sent = fixture.settings_host().calls_of("orchestrator:send");
    assert_eq!(sent.last().and_then(|call| call.args[0].as_str()), Some("Bump the parser"));
    rt.frame(0.05);
    assert!(rt.state.angelo.quick.is_none(), "the box closes once Angelo has it");
    assert!(rt.find(super::quick::KEY).is_none());
}

#[test]
fn the_shortcut_focuses_the_box_on_angelo_page() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.update(|s, _| s.show_angelo());
    rt.frame(0.6);
    rt.update(|s, tx| assert!(super::quick::shortcut(s, tx)));
    rt.frame(0.7);
    assert!(rt.state.angelo.quick.is_none());
    assert!(rt.state.angelo.draft.focused);
}
