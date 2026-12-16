use std::sync::Arc;

use rune::{Env, Runtime};

use super::{Mode, history, scenes};
use crate::app::{State, WINDOW_SIZE};
use crate::data::review::fixture::ReviewFixture;
use crate::data::{Action, Delivery, FixtureSource};
use crate::workspace;

pub(crate) fn runtime(scene: fn(&mut State)) -> Runtime<State> {
    let mut state = State::fixture();
    scene(&mut state);
    let mut rt = Runtime::new(state, workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    step(&mut rt, 0.0);
    rt
}

/// The scene's runtime from then on writing to the returned fixture, which plays `review`, with the open Chat's turn
/// `running` or not.
pub(crate) fn recorded(scene: fn(&mut State), review: ReviewFixture, running: bool) -> (Runtime<State>, FixtureSource) {
    let mut rt = runtime(scene);
    let source = FixtureSource::new().with_review(review);
    rt.state.source = Arc::new(source.clone());
    rt.state.composer.running = running;
    (rt, source)
}

/// The messages sent to the Chat, with how each was delivered.
pub(crate) fn sent(source: &FixtureSource) -> Vec<(String, Delivery)> {
    let sends = source.recorder().actions().into_iter();
    sends
        .filter_map(
            |action| if let Action::Send { message, .. } = action { Some((message.body.to_string(), message.delivery)) } else { None },
        )
        .collect()
}

pub(crate) fn step(rt: &mut Runtime<State>, clock: f64) {
    rt.update(|s, tx| {
        super::poll(s, clock, tx);
        crate::workspace::panel::diff::poll(s, tx);
    });
    rt.frame(clock);
}

pub(crate) fn click(rt: &mut Runtime<State>, key: &str) {
    let (x, y) = rt.find(key).unwrap_or_else(|| panic!("{key} is not drawn"));
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    let clock = rt.state.review.clock + 0.016;
    step(rt, clock);
}

pub(crate) fn key_with(rt: &Runtime<State>, part: &str) -> Option<String> {
    rt.elements().into_iter().filter(|element| !element.exiting).filter_map(|element| element.key).find(|key| key.contains(part))
}

pub(crate) fn tree(rt: &Runtime<State>) -> String {
    format!("{:?}", rt.accessibility_tree())
}

#[test]
fn the_changes_tab_lists_the_uncommitted_and_branch_files() {
    let rt = runtime(scenes::changes);
    assert!(rt.presented("changes").is_some());
    assert_eq!(rt.state.review.shown_mode(), Mode::Uncommitted);
    let tree = tree(&rt);
    for label in ["Changes and pull requests", "Not committed", "On this branch", "Refresh changes"] {
        assert!(tree.contains(label), "{label} missing");
    }
    let files = rt.state.review.files(Mode::Uncommitted);
    assert!(!files.is_empty());
}

#[test]
fn the_changes_card_draws_the_tabs_as_its_header_and_closes_with_the_dock() {
    let mut rt = runtime(scenes::changes);
    assert!(rt.presented("dock/changes").is_some());
    assert!(rt.presented("changes/tabs-row").is_some());
    assert!(rt.presented("dock/changes/tab").is_none(), "the tabs row replaces the generic header");
    rt.update(|s, _| s.toggle_dock(crate::workspace::dock::PanelKind::Changes));
    step(&mut rt, 2.0);
    assert!(!super::shown(&rt.state));
    assert!(rt.presented("changes").is_none());
}

#[test]
fn the_pr_pills_open_the_changes_card_on_the_pr() {
    let mut rt = runtime(|s| {
        scenes::pr_ready(s);
        s.toggle_dock(crate::workspace::dock::PanelKind::Changes);
        let source = s.source.clone();
        s.review.choose_tab(source.as_ref(), None);
    });
    assert!(!super::pr_shown(&rt.state));
    rt.update(|s, _| super::show_pr(s));
    step(&mut rt, 0.1);
    assert!(super::pr_shown(&rt.state));
    assert!(tree(&rt).contains("Pull request"));
}

#[test]
fn a_folder_folds_and_unfolds_its_files() {
    let mut rt = runtime(scenes::changes);
    let key = key_with(&rt, "/folder:").expect("a folder row");
    let before = rt.state.review.collapsed.len();
    click(&mut rt, &key);
    assert_eq!(rt.state.review.collapsed.len(), before + 1);
    click(&mut rt, &key);
    assert_eq!(rt.state.review.collapsed.len(), before);
}

#[test]
fn a_late_answer_wakes_the_window_once_it_is_there_to_land() {
    use std::sync::Mutex;
    use std::sync::mpsc::{Sender, channel};
    use std::task::{Poll, Wake};

    struct Ping(Mutex<Sender<()>>);
    impl Wake for Ping {
        fn wake(self: Arc<Self>) {
            let _ = self.0.lock().unwrap().send(());
        }
    }
    let mut first = true;
    let late: crate::data::DataFuture<u32> = Box::pin(std::future::poll_fn(move |cx| {
        if std::mem::take(&mut first) {
            cx.waker().wake_by_ref();
            Poll::Pending
        } else {
            Poll::Ready(Ok(7))
        }
    }));
    let (send, woken) = channel();
    let mut read = super::load::Read::default();
    read.start_waking(late, Arc::new(Ping(Mutex::new(send))).into());
    assert!(read.loading());
    woken.recv_timeout(std::time::Duration::from_secs(10)).expect("the window is woken");
    assert!(read.land(), "the answer is there when the window wakes");
    assert_eq!(read.ok(), Some(&7));
}

#[test]
fn the_clean_folder_says_so() {
    let rt = runtime(scenes::changes_clean);
    assert!(tree(&rt).contains("No changes yet."));
}

#[test]
fn the_commits_view_lists_commits_and_copies_a_sha() {
    let mut rt = runtime(scenes::commits);
    assert!(rt.state.review.comparison.commits);
    let sha = key_with(&rt, "changes/commit-sha:").expect("a SHA chip");
    click(&mut rt, &sha);
    let full = sha.trim_start_matches("changes/commit-sha:").to_string();
    assert_eq!(rt.state.review.comparison.copied.get(&full).copied(), Some("SHA copied"));
}

#[test]
fn the_files_and_commits_switch_keeps_its_choice() {
    let mut rt = runtime(scenes::changes);
    rt.update(|s, _| history::set_view(s, true));
    step(&mut rt, 0.1);
    assert!(rt.state.review.comparison.commits);
    rt.update(|s, _| history::set_view(s, false));
    step(&mut rt, 0.2);
    assert!(!rt.state.review.comparison.commits);
}

#[test]
fn a_pr_tab_switches_to_the_pr_and_back() {
    let mut rt = runtime(scenes::changes);
    let number = rt.state.review.target.prs.first().and_then(|pr| pr.number).expect("the Chat has a PR");
    click(&mut rt, &format!("changes/tab/pr:{number}"));
    assert_eq!(rt.state.review.shown_mode(), Mode::Pr);
    assert!(tree(&rt).contains("Pull request"));
    click(&mut rt, "changes/tab/changes");
    assert_eq!(rt.state.review.shown_mode(), Mode::Uncommitted);
}

#[test]
fn the_comparison_picker_opens_with_its_search() {
    let rt = runtime(scenes::comparison);
    assert!(tree(&rt).contains("Search"));
}
