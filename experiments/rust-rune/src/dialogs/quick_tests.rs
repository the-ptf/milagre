use std::path::PathBuf;

use rune::{ClipboardContent, ClipboardImage, Env, Key, KeyEvent, Mods, Runtime};
use serde_json::json;

use super::issues::{DEBOUNCE, SEARCH, WORKSPACES, github_first_message};
use super::new_worktree::{INPUT, MAX_IMAGES};
use crate::app::{State, WINDOW_SIZE, spec};
use crate::data::{Action, FixtureSource, Isolation};
use crate::platform::commands::Command;

fn runtime(fixture: &FixtureSource) -> Runtime<State> {
    let mut rt = rune::App::new(spec()).headless_runtime(WINDOW_SIZE, Env::new(true, 2.0));
    let source = fixture.clone();
    rt.update(move |s, _| *s = State::on_fixture(source));
    rt.frame(0.0);
    rt
}

fn key(rt: &mut Runtime<State>, key: Key, mods: Mods) {
    rt.key(KeyEvent { key, mods });
    rt.frame(1.0 / 60.0);
}

fn focused(rt: &mut Runtime<State>) -> Option<String> {
    let mut out = None;
    rt.update(|_, tx| out = tx.focused().map(str::to_owned));
    out
}

fn type_text(rt: &mut Runtime<State>, text: &str) {
    for c in text.chars() {
        key(rt, Key::Text(c.to_string()), Mods::default());
    }
}

fn started(fixture: &FixtureSource) -> Vec<crate::data::NewChatRequest> {
    fixture
        .recorder()
        .actions()
        .into_iter()
        .filter_map(|action| match action {
            Action::StartChat(request) => Some(request),
            _ => None,
        })
        .collect()
}

#[test]
fn new_worktree_starts_in_its_own_worktree_and_stays_on_the_send_stay_chord() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.update(|s, tx| s.run_command(Command::NewWorktree, tx));
    rt.frame(1.0 / 60.0);
    assert!(rt.state.dialogs.new_worktree.is_some());
    assert!(rt.find("new-worktree").is_some());
    assert_eq!(focused(&mut rt), Some(INPUT.to_string()));
    type_text(&mut rt, "Tidy the README");
    key(&mut rt, Key::Enter, Mods { cmd: true, ..Mods::default() });
    let requests = started(&fixture);
    assert_eq!(requests.len(), 1);
    assert_eq!(requests[0].isolation, Isolation::Worktree);
    assert_eq!(&*requests[0].message.body, "Tidy the README");
    let dialog = rt.state.dialogs.new_worktree.as_ref().expect("the box stays");
    assert_eq!(dialog.started, 1);
    assert!(dialog.text.text.is_empty());
    assert!(rt.find("new-worktree/started").is_some());
    type_text(&mut rt, "Then the changelog");
    key(&mut rt, Key::Enter, Mods::default());
    assert_eq!(started(&fixture).len(), 2);
    assert!(rt.state.dialogs.new_worktree.is_none(), "Enter starts and closes");
}

#[test]
fn new_worktree_takes_up_to_ten_pictures_and_starts_with_them() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.update(|s, tx| s.run_command(Command::NewWorktree, tx));
    rt.frame(1.0 / 60.0);
    let shots: Vec<PathBuf> = (1..=11).map(|i| PathBuf::from(format!("/tmp/fieldnotes/shot-{i}.png"))).collect();
    let (x, y) = rt.find(INPUT).expect("the box");
    rt.drop_files(shots, Some((x, y)));
    rt.frame(1.0 / 60.0);
    let dialog = rt.state.dialogs.new_worktree.as_ref().expect("the box");
    assert_eq!(dialog.images.len(), MAX_IMAGES);
    assert_eq!(dialog.image_error.as_deref(), Some("Attach at most 10 images."));
    assert!(rt.find("new-worktree/attachment/9").is_some());
    assert!(rt.find("new-worktree/error").is_some());
    let (x, y) = rt.find("new-worktree/attachment/9/remove").expect("its remove button");
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(1.0 / 60.0);
    rt.paste_content(ClipboardContent::new("").with_files([PathBuf::from("/tmp/fieldnotes/notes.txt")]));
    rt.frame(1.0 / 60.0);
    let dialog = rt.state.dialogs.new_worktree.as_ref().expect("the box");
    assert_eq!((dialog.images.len(), dialog.image_error.as_deref()), (9, Some("Use PNG, JPEG, WebP, or GIF images.")));
    rt.paste_content(ClipboardContent::new("").with_image(ClipboardImage::from_rgba(2, 2, &[200; 16]).expect("an image")));
    rt.frame(1.0 / 60.0);
    assert_eq!(rt.state.dialogs.new_worktree.as_ref().map(|d| d.images.len()), Some(10), "a pasted picture attaches");
    key(&mut rt, Key::Enter, Mods { cmd: true, ..Mods::default() });
    let request = started(&fixture).pop().expect("pictures alone start it");
    assert_eq!(request.message.images.len(), 10);
    assert_eq!(request.message.images[0].path.as_deref(), Some("/tmp/fieldnotes/shot-1.png"));
    assert!(request.message.images[9].data.is_some(), "the pasted picture goes as an upload");
    let dialog = rt.state.dialogs.new_worktree.as_ref().expect("the box stays");
    assert!(dialog.images.is_empty() && dialog.image_error.is_none());
}

#[test]
fn new_worktree_closes_on_escape_and_stays_shut_while_a_link_is_open() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.update(|s, tx| s.run_command(Command::NewWorktree, tx));
    rt.frame(1.0 / 60.0);
    key(&mut rt, Key::Escape, Mods::default());
    assert!(rt.state.dialogs.new_worktree.is_none());
    assert!(started(&fixture).is_empty());
    let mut state = State::fixture();
    crate::canvas::scenes::link(&mut state);
    assert!(!state.dialogs_show_new_worktree());
}

#[test]
fn a_github_issue_starts_the_new_chat_with_main_first_message() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.update(|s, tx| s.dialogs_github_issues(tx));
    rt.frame(1.0 / 60.0);
    assert!(rt.state.composer.new_chat.is_some(), "the tray opens under the picker");
    assert_eq!(focused(&mut rt), Some(SEARCH.to_string()));
    let asked = fixture.settings_host().calls_of("github:issues");
    assert_eq!(asked.last().map(|call| call.args[0]["fresh"].clone()), Some(json!(false)));
    assert!(rt.find("issues/0").is_some());
    assert!(rt.find("issues/repo").is_some());
    type_text(&mut rt, "accented");
    rt.frame(1.0);
    let shown: Vec<String> = rt
        .state
        .dialogs
        .issues
        .as_ref()
        .and_then(|p| p.list.as_ref())
        .map(|l| l.issues.iter().map(|i| i.label.clone()).collect())
        .unwrap_or_default();
    assert_eq!(shown, ["#224 Journal search misses accented words"]);
    key(&mut rt, Key::Enter, Mods::default());
    let requests = started(&fixture);
    let expected = github_first_message(
        "alex/fieldnotes#224",
        "Journal search misses accented words",
        "https://github.com/alex/fieldnotes/issues/224",
        "",
    );
    assert_eq!(requests.last().map(|r| r.message.body.to_string()), Some(expected));
    assert!(rt.state.dialogs.issues.is_none());
}

#[test]
fn link_issue_links_the_worktree_and_says_how_the_branch_changed() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    let chat = (*rt.state.open).clone().expect("an open Chat");
    rt.update(|s, tx| s.dialogs_link_issue(&chat, tx));
    rt.frame(1.0 / 60.0);
    assert!(rt.find("issues/0").is_some());
    rt.update(|s, _| s.dialogs_issue_pick(0));
    rt.frame(1.0);
    let linked = fixture.settings_host().calls_of("worktree:link-issue");
    assert_eq!(linked.len(), 1);
    assert_eq!(linked[0].args[0]["key"], json!("FLD-42"));
    assert!(rt.state.notices.notice.as_ref().is_some_and(|(words, _)| words.starts_with("Branch renamed to")));
    rt.update(|s, _| s.dialogs_unlink_issue(&chat));
    rt.frame(2.0);
    assert_eq!(fixture.settings_host().calls_of("worktree:unlink-issue").len(), 1);
}

fn listed(rt: &Runtime<State>) -> Vec<String> {
    rt.state
        .dialogs
        .issues
        .as_ref()
        .and_then(|p| p.list.as_ref())
        .map(|l| l.issues.iter().map(|i| i.label.clone()).collect())
        .unwrap_or_default()
}

#[test]
fn an_issue_query_waits_a_quarter_second_after_the_last_keystroke() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.update(|s, tx| s.dialogs_github_issues(tx));
    rt.frame(1.0 / 60.0);
    let asked = || fixture.settings_host().calls_of("github:issues");
    assert_eq!(asked().len(), 1, "opening asks at once");
    assert!(asked()[0].args[0].get("query").is_none(), "an empty query is left out");
    type_text(&mut rt, "rest");
    rt.frame(DEBOUNCE - 0.05);
    assert_eq!(asked().len(), 1, "still typing");
    rt.frame(0.1);
    assert_eq!(asked().len(), 2);
    assert_eq!(asked()[1].args[0]["query"], json!("rest"));
    assert_eq!(listed(&rt), ["#231 Rest timer keeps counting after the workout ends"]);
    for _ in 0..4 {
        key(&mut rt, Key::Backspace, Mods::default());
    }
    assert_eq!(asked().len(), 3, "clearing it asks at once");
    assert!(asked()[2].args[0].get("query").is_none());
}

#[test]
fn a_github_issue_carries_its_repository_number_and_the_typed_note_into_a_new_worktree() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.update(|s, tx| s.dialogs_github_issues(tx));
    rt.frame(1.0 / 60.0);
    rt.update(|s, _| s.composer.edit = rune::TextEdit::new("Only the search box"));
    rt.update(|s, _| s.dialogs_issue_pick(0));
    rt.frame(1.0 / 60.0);
    let request = started(&fixture).pop().expect("a Chat started");
    assert_eq!(request.isolation, Isolation::Worktree, "an issue always starts in its own Worktree");
    let issue = request.github_issue.expect("the issue rides with it");
    assert_eq!((&*issue.repo, issue.number, issue.note.as_deref()), ("alex/fieldnotes", 231, Some("Only the search box")));
    assert!(request.message.body.ends_with("Only the search box"));
}

#[test]
fn linear_workspaces_show_as_tabs_and_a_tab_lists_its_issues() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    let chat = (*rt.state.open).clone().expect("an open Chat");
    rt.update(|s, tx| s.dialogs_link_issue(&chat, tx));
    rt.frame(1.0 / 60.0);
    assert!(rt.find(WORKSPACES).is_some(), "two workspaces show as tabs");
    assert!(listed(&rt)[0].starts_with("FLD-"));
    let (x, y) = rt.find(&format!("{WORKSPACES}/1")).expect("Harbor Labs");
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(1.0 / 60.0);
    let asked = fixture.settings_host().calls_of("linear:issues");
    assert_eq!(asked.last().map(|call| call.args[0]["workspace"].clone()), Some(json!("harbor-labs")));
    assert_eq!(listed(&rt), ["HBR-12 Ferry times are an hour off after the clocks change", "HBR-9 Dock map pins overlap when zoomed out"]);
    assert_eq!(rt.state.dialogs.issues.as_ref().and_then(|p| p.listed.as_deref()), Some("harbor-labs"));
    rt.update(|s, _| s.dialogs_issues_workspace("harbor-labs"));
    assert_eq!(fixture.settings_host().calls_of("linear:issues").len(), asked.len(), "the listed tab doesn't ask again");
}
