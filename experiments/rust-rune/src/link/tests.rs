use rune::{Env, Runtime, Tx};

use crate::app::{State, WINDOW_SIZE};
use crate::data::canvas_fixture::{CHECKOUT, PAIRING};
use crate::platform::commands::Command;
use crate::workspace::dock::PanelKind;

fn runtime(scene: fn(&mut State)) -> Runtime<State> {
    let mut state = State::fixture();
    scene(&mut state);
    let mut rt = Runtime::new(state, crate::workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.frame(0.0);
    rt.frame(0.1);
    rt
}

fn press(rt: &mut Runtime<State>, key: &str) {
    assert!(rt.accessibility_action(key, rune::accesskit::Action::Click, None), "{key} takes a click");
    rt.frame(1.0);
}

#[test]
fn a_link_opens_on_its_chat_with_the_links_name_and_its_own_corner() {
    let mut rt = runtime(|s| s.open_link_workspace(PAIRING, Some(1)));
    assert!(rt.state.link_shown());
    assert_eq!(rt.state.model.info.project, "Pairing");
    assert_eq!(rt.state.model.info.title, "Pair on the checkout form");
    assert!(rt.find("corner/changes").is_some());
    assert!(rt.find("corner/canvas").is_some());
    assert!(rt.find("corner/details").is_none());
    assert!(rt.find("corner/terminal").is_none());
    press(&mut rt, "corner/canvas");
    assert!(rt.state.canvas.open);
    assert_eq!(rt.state.canvas.focus.as_ref().map(|link| link.id.as_str()), Some(PAIRING));
    assert!(rt.find("corner/changes").is_none(), "Changes hides over the canvas");
}

#[test]
fn without_a_chat_the_link_opens_on_its_latest() {
    let s = {
        let mut s = State::fixture();
        s.open_link_workspace(CHECKOUT, None);
        s
    };
    assert_eq!(s.link.open.as_ref().and_then(|link| link.session), Some(2));
}

#[test]
fn the_links_canvas_shows_only_its_projects() {
    let mut s = State::fixture();
    s.open_link_workspace(CHECKOUT, Some(1));
    s.open_canvas();
    let model = s.canvas_model().expect("model");
    let projects: Vec<_> = model.graph.sections.iter().map(|section| section.name.to_string()).collect();
    assert_eq!(projects.len(), 2, "{projects:?}");
    assert!(projects.contains(&"site".to_owned()) && projects.contains(&"fieldnotes".to_owned()));
    assert!(
        model.edges.iter().any(|edge| matches!(&edge.kind, crate::canvas::model::EdgeKind::Membership { name, .. } if name == "Checkout"))
    );
    let left = model.graph.sections.iter().flat_map(|section| &section.cards).count();
    assert!(left > 0);
    assert!(model.graph.sections.iter().all(|section| section.cards.iter().all(|card| !card.project_path.contains("milagre-ade"))));
}

#[test]
fn changes_list_every_member_and_a_file_reads_its_members_worktree() {
    let mut rt = runtime(|s| {
        s.open_link_workspace(CHECKOUT, Some(1));
        s.open_dock(PanelKind::Changes);
    });
    let members: Vec<_> = rt.state.link.open.as_ref().expect("open").members().to_vec();
    assert_eq!(members.len(), 2);
    for member in &members {
        assert!(rt.find(&format!("link/changes/{}/header", member.project_id)).is_some());
    }
    let second = &members[1];
    let file =
        rt.state.link.open.as_ref().and_then(|link| link.lists.get(&second.project_id)).and_then(|lists| match lists.uncommitted.ok() {
            Some(crate::logic::diff::git::DiffFilesResult::Repo(repo)) => repo.files.first().map(|file| file.path.clone()),
            _ => None,
        });
    let file = file.expect("the second member changed a file");
    press(&mut rt, &format!("link/{}/uncommitted/file:{file}", second.project_id));
    assert_eq!(rt.state.review.target.cwd.as_deref(), Some(second.worktree_path.as_ref()));
    assert_eq!(rt.state.review.diff.active_path(), Some(file.as_str()));
    press(&mut rt, &format!("link/changes/{}/header", members[0].project_id));
    assert!(rt.find(&format!("link/changes/{}/files", members[0].project_id)).is_none(), "folded");
}

#[test]
fn a_link_project_the_chat_hasnt_changed_says_so() {
    let rt = runtime(|s| {
        s.open_link_workspace(CHECKOUT, Some(2));
        s.open_dock(PanelKind::Changes);
    });
    assert_eq!(rt.state.link.open.as_ref().expect("open").members().len(), 1);
    assert!(rt.find("link/changes//fixture/fieldnotes/pending").is_some());
}

#[test]
fn the_palette_offers_the_links_commands_chats_and_projects() {
    let mut s = State::fixture();
    s.open_link_workspace(CHECKOUT, Some(1));
    let items = crate::link::palette_items(&s).expect("in the Link");
    let labels: Vec<_> = items.iter().map(|item| (item.group.as_str(), item.label.as_str())).collect();
    assert_eq!(&labels[..3], &[("Actions", "New Chat"), ("Actions", "Link Projects\u{2026}"), ("Actions", "Edit Link\u{2026}")]);
    assert!(labels.contains(&("Chats", "Shared receipt layout")));
    assert!(labels.contains(&("Projects", "site")));
    s.run_command(Command::NewChat, &mut Tx::default());
    assert_eq!(s.link.open.as_ref().and_then(|link| link.session), None, "New Chat starts a draft in the Link");
}

#[test]
fn opening_a_projects_chat_leaves_the_link() {
    let mut s = State::fixture();
    let key = s.model.rows.first().map(|row| row.key.clone()).expect("a row");
    s.open_link_workspace(PAIRING, Some(1));
    s.open_chat(&key);
    assert!(s.link.open.is_none());
    assert!(!s.link_shown());
}

#[test]
fn a_link_state_push_reads_the_open_link_again() {
    let fixture = crate::data::FixtureSource::new();
    let mut s = State::on_fixture(fixture.clone());
    s.open_link_workspace(PAIRING, Some(1));
    if let Some(link) = s.link.open.as_mut() {
        link.opened.link.name = "stale".into();
    }
    fixture.recorder().push("link:state");
    let mut rt = Runtime::new(s, crate::workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.update(|s, tx| {
        assert!(super::poll(s, tx));
    });
    assert_eq!(rt.state.link.open.as_ref().map(|link| link.opened.link.name.as_str()), Some("Pairing"));
    assert_eq!(rt.state.model.info.title, "Pair on the checkout form");
}

fn newest_project(s: &State) -> String {
    let scope = s.sidebar.data.scopes.iter().find(|scope| &*scope.project.computer == crate::data::LOCAL && !scope.project.hidden);
    format!("{}#", scope.map(|scope| scope.project.scope().0.to_string()).expect("a Project"))
}

fn run_angelo(s: &mut State) {
    let item =
        crate::link::palette_items(s).and_then(|items| items.into_iter().find(|item| item.id == "link/orchestrator")).expect("Angelo");
    s.palette_run(item, &mut Tx::default());
}

#[test]
fn the_links_palette_offers_angelo_while_it_is_on() {
    let mut s = State::fixture();
    s.angelo.snapshot.enabled = true;
    s.open_link_workspace(CHECKOUT, Some(1));
    let items = crate::link::palette_items(&s).expect("in the Link");
    let labels: Vec<_> = items.iter().map(|item| (item.group.as_str(), item.label.as_str())).collect();
    assert_eq!(labels[3], ("Actions", "Angelo"), "{labels:?}");
    s.angelo.snapshot.enabled = false;
    let items = crate::link::palette_items(&s).expect("in the Link");
    assert!(!items.iter().any(|item| item.id == "link/orchestrator"));
}

#[test]
fn angelo_from_a_link_keeps_the_project_loaded_behind_it() {
    let mut s = State::fixture();
    s.angelo.snapshot.enabled = true;
    let newest = newest_project(&s);
    let key = s.model.rows.iter().map(|row| row.key.clone()).find(|key| !key.starts_with(&newest)).expect("a row in an older Project");
    s.open_chat(&key);
    s.open_link_workspace(PAIRING, Some(1));
    assert!(s.link_shown());
    run_angelo(&mut s);
    assert!(s.angelo.open);
    assert!(s.link.open.is_none(), "the Link closes");
    assert_eq!(s.open.as_deref(), Some(key.as_str()), "on the Chat it covered");
}

#[test]
fn angelo_from_a_link_with_nothing_behind_it_opens_the_newest_project() {
    let mut s = State::fixture();
    s.angelo.snapshot.enabled = true;
    *s.open = None;
    s.open_link_workspace(PAIRING, Some(1));
    run_angelo(&mut s);
    assert!(s.angelo.open && s.link.open.is_none());
    let newest = newest_project(&s);
    assert!(s.open.as_deref().is_some_and(|open| open.starts_with(&newest)), "{:?} in {newest}", s.open);
}

#[test]
fn angelo_from_a_link_with_no_project_to_land_on_stays_in_the_link() {
    let mut s = State::fixture();
    s.angelo.snapshot.enabled = true;
    *s.open = None;
    for scope in &mut s.sidebar.data.scopes {
        scope.project.hidden = true;
    }
    s.open_link_workspace(PAIRING, Some(1));
    run_angelo(&mut s);
    assert!(!s.angelo.open);
    assert!(s.link_shown());
}
