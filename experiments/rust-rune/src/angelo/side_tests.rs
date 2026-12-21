use rune::{App, Env, Runtime};

use super::Task;
use super::side::{RULE, SidePanel};
use super::tasks::Column;
use crate::app::{State, WINDOW_SIZE, spec};
use crate::data::fixture::{FixtureSource, NOW};

fn runtime() -> Runtime<State> {
    let fixture = FixtureSource::new();
    let mut rt = App::new(spec()).headless_runtime(WINDOW_SIZE, Env::new(true, 2.0));
    rt.update(move |s, _| {
        *s = State::on_fixture(fixture);
        s.angelo.clock = Some(NOW);
    });
    rt.frame(0.0);
    rt.update(|s, _| s.show_angelo());
    rt.frame(1.0);
    rt
}

fn rect(rt: &Runtime<State>, key: &str) -> [f32; 4] {
    rt.presented(key).unwrap_or_else(|| panic!("{key} is drawn")).0
}

fn press(rt: &mut Runtime<State>, key: &str, at: f64) {
    assert!(rt.accessibility_action(key, rune::accesskit::Action::Click, None), "{key} takes a click");
    rt.frame(at);
}

fn task(id: &str, state: &str, title: &str) -> Task {
    Task {
        id: id.into(),
        state: state.into(),
        prompt: title.into(),
        title: title.into(),
        created_at: NOW - 5 * 60_000,
        outcome: "reply".into(),
        role: "build".into(),
        ..Task::default()
    }
}

#[test]
fn the_view_controls_start_at_the_side_panels_left_edge_and_end_at_its_right() {
    let mut rt = runtime();
    let panel = rect(&rt, "angelo/side");
    let controls = rect(&rt, "angelo/header/controls");
    let toggle = rect(&rt, "angelo/side-toggle");
    assert_eq!(panel[2], RULE.default);
    assert!((controls[0] - panel[0]).abs() < 0.5, "controls {controls:?} start where the panel {panel:?} does");
    assert!((controls[2] - panel[2]).abs() < 0.5, "as wide as the panel");
    assert!((toggle[0] + toggle[2] - (panel[0] + panel[2])).abs() < 0.5, "the toggle ends at the panel's right edge");
    rt.update(|s, _| s.angelo.side.set_width(400.0));
    rt.frame(2.0);
    let (panel, controls) = (rect(&rt, "angelo/side"), rect(&rt, "angelo/header/controls"));
    assert!((controls[0] - panel[0]).abs() < 0.5 && (controls[2] - 400.0).abs() < 0.5, "a resized panel takes the controls along");
    press(&mut rt, "angelo/side-toggle", 3.0);
    rt.frame(10.0);
    assert!(!rt.state.angelo.side.shown);
    assert!(rt.find("angelo/side").is_none());
    let (controls, toggle) = (rect(&rt, "angelo/header/controls"), rect(&rt, "angelo/side-toggle"));
    assert!((controls[0] + controls[2] - toggle[0] - toggle[2]).abs() < 0.5, "hidden, the toggle ends the controls");
    assert!(controls[2] <= toggle[2] + 0.5, "and they hug the toggle: {controls:?}");
    let tree = format!("{:?}", rt.accessibility_tree());
    assert!(tree.contains("Show the side panel"), "{tree}");
}

#[test]
fn the_side_panel_lists_tasks_by_column_and_done_starts_folded() {
    let mut rt = runtime();
    rt.update(|s, _| {
        let mut asking = task("t1", "needs-answer", "Pick a database");
        asking.question = Some(super::snapshot::Question { text: "Postgres or SQLite?".into(), options: Vec::new() });
        let mut failed = task("t2", "failed", "Rename the app");
        failed.error = Some("No Project matched".into());
        let started = s.sidebar.data.scopes.iter().find_map(|scope| {
            scope.state.sessions.values().find(|chat| chat.done_at.is_some()).map(|chat| (scope.project.path.to_string(), chat.id))
        });
        let (path, id) = started.expect("a Done Chat in the fixture");
        let mut done = task("t3", "started", "Ship the login form");
        done.project = Some(path);
        done.session = Some(id);
        s.angelo.snapshot.tasks =
            vec![task("t0", "routing", "Still reading"), asking, failed, done, task("t4", "waiting", "Tidy the docs")];
    });
    rt.frame(2.0);
    let columns: Vec<_> = rt.state.angelo_cards().iter().map(|card| (card.id.clone(), card.column)).collect();
    assert!(!columns.iter().any(|(id, _)| id == "t0"), "a message still being read isn't a task yet");
    assert!(columns.contains(&("t1".into(), Column::Needs)) && columns.contains(&("t2".into(), Column::Needs)));
    assert!(columns.contains(&("t3".into(), Column::Done)) && columns.contains(&("t4".into(), Column::Running)));
    assert!(rt.find("angelo/task/t1").is_some());
    let tree = format!("{:?}", rt.accessibility_tree());
    assert!(tree.contains("Postgres or SQLite?") && tree.contains("No Project matched"), "a waiting task says why");
    assert!(rt.find("angelo/section/done/header").is_some());
    assert!(rt.find("angelo/task/t3").is_none(), "Done starts folded");
    press(&mut rt, "angelo/section/done/header", 3.0);
    assert!(rt.find("angelo/task/t3").is_some());
    press(&mut rt, "angelo/section/needs/header", 4.0);
    assert!(rt.find("angelo/task/t1").is_none());
    let key = rt.state.angelo_cards().into_iter().find(|card| card.id == "t3").and_then(|card| card.key).expect("its Chat");
    press(&mut rt, "angelo/task/t3", 5.0);
    assert!(rt.state.angelo.open, "a row opens its Chat beside the page");
    assert_eq!(rt.state.angelo.pane.as_deref(), Some(key.as_str()));
    assert_eq!(rt.state.open.as_deref(), Some(key.as_str()));
}

#[test]
fn the_side_panel_remembers_whether_it_shows_its_width_and_its_sections() {
    let dir = std::env::temp_dir().join(format!("rune-angelo-side-{}", std::process::id()));
    let file = dir.join(super::side::FILE_NAME);
    let mut side = SidePanel::load(Some(file.clone()));
    assert!(side.shown && side.width == RULE.default && !side.section_open(Column::Done));
    side.toggle();
    side.set_width(900.0);
    side.toggle_section(Column::Done);
    let saved: serde_json::Value = serde_json::from_slice(&std::fs::read(&file).expect("saved")).expect("JSON");
    assert_eq!(saved[super::side::SHOWN_KEY], "0");
    assert_eq!(saved[super::side::WIDTH_KEY], "480");
    assert_eq!(saved[super::side::SECTIONS_KEY], r#"{"done":true}"#);
    side.set_chat_width(2000.0);
    let saved: serde_json::Value = serde_json::from_slice(&std::fs::read(&file).expect("saved")).expect("JSON");
    assert_eq!(saved[super::side::CHAT_WIDTH_KEY], "2000", "the task pane has no fixed ceiling, the page's room caps it");
    let again = SidePanel::load(Some(file));
    assert!(!again.shown && again.width == RULE.max && again.section_open(Column::Done));
    assert_eq!(again.chat_width, 2000.0);
    drop(std::fs::remove_dir_all(dir));
}

#[test]
fn the_pill_sits_at_the_windows_centre_while_its_neighbours_fit() {
    let mut rt = runtime();
    rt.update(|s, _| s.angelo.side.shown = false);
    rt.frame(2.0);
    let pill = rect(&rt, "angelo/pill-button");
    let window = rt.state.window()[0];
    assert!(((pill[0] + pill[2] / 2.0) - window / 2.0).abs() < 1.0, "the pill is centred on the window: {pill:?} in {window}");
}
