use rune::{App, Env, Runtime};

use crate::angelo::View;
use crate::app::{State, WINDOW_SIZE, spec};
use crate::data::fixture::FixtureSource;
use crate::logic::prs::list::{Checks, ChecksState, PrRow};

fn runtime(fixture: &FixtureSource) -> Runtime<State> {
    let mut rt = App::new(spec()).headless_runtime(WINDOW_SIZE, Env::new(true, 2.0));
    let source = fixture.clone();
    rt.update(move |s, _| {
        *s = State::on_fixture(source);
        s.angelo.clock = Some(crate::data::fixture::NOW);
        s.angelo.today.zone = super::Clock(Some(0));
        s.show_angelo();
        s.angelo_show_view(View::Today);
    });
    rt.frame(0.0);
    rt.frame(1.0);
    rt
}

#[test]
fn today_shows_its_four_sections_from_the_sources() {
    let fixture = FixtureSource::new();
    let rt = runtime(&fixture);
    for key in ["needs", "queue", "working", "done"] {
        assert!(rt.find(&format!("angelo/today/{key}")).is_some(), "{key}");
    }
    for method in ["pull-requests:list", "linear:issues", "github:issues", "routines:list"] {
        assert!(!fixture.settings_host().calls_of(method).is_empty(), "{method}");
    }
    let today = rt.state.today_sections();
    assert!(today.needs.iter().any(|item| item.meta == "#209 · has conflicts"));
    assert!(today.working.iter().any(|item| item.title == "Watching #214 until it merges"));
    assert!(today.done.iter().any(|item| item.title.starts_with("Merged ")));
}

#[test]
fn the_pill_opens_and_leaves_today() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    assert_eq!(rt.state.angelo.shown_view(), View::Today);
    rt.update(|s, _| s.surfaces.open("angelo/pill"));
    rt.frame(2.0);
    assert!(rt.accessibility_action("angelo/pill/view/chat", rune::accesskit::Action::Click, None));
    rt.frame(3.0);
    assert!(rt.find("angelo/today").is_none());
    assert_eq!(rt.state.angelo.shown_view(), View::Chat);
    rt.update(|s, _| s.surfaces.open("angelo/pill"));
    rt.frame(4.0);
    assert!(rt.accessibility_action("angelo/pill/view/today", rune::accesskit::Action::Click, None));
    rt.frame(5.0);
    assert!(rt.find("angelo/today").is_some());
}

#[test]
fn merge_asks_once_more_then_merges_with_the_head() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.update(|s, _| {
        let row = PrRow {
            url: "https://github.com/alex/fieldnotes/pull/230".into(),
            number: 230,
            title: "fix: tidy".into(),
            authored: true,
            mergeable: Some(crate::logic::prs::list::Mergeable::Mergeable),
            review_decision: Some(crate::logic::prs::list::ReviewDecision::Approved),
            checks: Checks { state: ChecksState::Pass, ..Checks::default() },
            head_oid: "deadbeef".into(),
            projects: vec![crate::logic::prs::list::ListProject {
                path: "/fixture/fieldnotes".into(),
                name: "fieldnotes".into(),
                cwd: "/fixture/fieldnotes".into(),
                computer: "local".into(),
            }],
            ..PrRow::default()
        };
        s.angelo.today.open.push(row);
    });
    rt.frame(2.0);
    let key = "angelo/today/row/pr:https://github.com/alex/fieldnotes/pull/230/action";
    let (x, y) = rt.find(key).expect("merge button");
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(3.0);
    assert!(fixture.settings_host().calls_of("pr:merge").is_empty());
    let merge = super::logic::Action::Merge {
        url: "https://github.com/alex/fieldnotes/pull/230".into(),
        number: 230,
        cwd: Some("/fixture/fieldnotes".into()),
        head: "deadbeef".into(),
    };
    assert_eq!(rt.state.angelo.today.stage(&merge.key()), Some(super::Stage::Confirm));
    let (x, y) = rt.find(key).unwrap();
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(4.0);
    let calls = fixture.settings_host().calls_of("pr:merge");
    assert_eq!(calls.last().map(|call| call.args[0]["head"].clone()), Some(serde_json::json!("deadbeef")));
    assert_eq!(calls.last().map(|call| call.args[0]["method"].clone()), Some(serde_json::json!("squash")));
}

#[test]
fn the_project_filter_keeps_that_projects_rows() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    let all = rt.state.today_sections().needs.len();
    rt.update(|s, _| s.today_set_project(Some("/fixture/fieldnotes".into())));
    rt.frame(2.0);
    let some = rt.state.today_sections().needs;
    assert!(!some.is_empty() && some.len() < all);
    assert!(some.iter().all(|item| item.project.as_deref() == Some("/fixture/fieldnotes")));
}
