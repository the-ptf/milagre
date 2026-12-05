use rune::{App, Env, Key, KeyEvent, Mods, Runtime, TextEdit};
use serde_json::json;

use super::scenes::{self, LIVE_ACTIVITY, PLAN_PICKER};
use crate::app::{State, WINDOW_SIZE, spec};
use crate::data::fixture::FixtureSource;
use crate::logic::prs::list::{Group, ListState, group};
use crate::test_support::click as press;

fn runtime(fixture: &FixtureSource, scene: fn(&mut State)) -> Runtime<State> {
    let mut state = State::on_fixture(fixture.clone());
    scene(&mut state);
    let mut rt = Runtime::new(state, crate::workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.poll = spec().poll;
    rt.frame(0.0);
    rt
}

fn key(rt: &mut Runtime<State>, key: KeyEvent) {
    rt.key(key);
    rt.frame(1.0);
}

fn escape() -> KeyEvent {
    KeyEvent { key: Key::Escape, mods: Mods::default() }
}

fn row_key(url: &str) -> String {
    format!("pr-row/{url}")
}

#[test]
fn the_sidebar_button_opens_the_page_and_again_leaves_it() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, |s| s.pull_requests.now = Some(crate::data::fixture::NOW));
    assert!(rt.find("pull-requests").is_none());
    press(&mut rt, "sidebar/pull-requests");
    assert!(rt.state.pull_requests.open);
    assert!(rt.find("pull-requests").is_some());
    assert!(rt.find("composer").is_none(), "the page stands in for the Chat");
    let asked: Vec<String> = fixture.settings_host().calls_of("pull-requests:list").into_iter().map(|call| call.computer).collect();
    assert!(asked.contains(&crate::data::LOCAL.to_string()), "{asked:?}");
    assert!(!asked.iter().any(|computer| computer == "atlas-mini"), "an offline computer isn't asked: {asked:?}");
    press(&mut rt, "sidebar/pull-requests");
    assert!(!rt.state.pull_requests.open);
    assert!(rt.find("composer").is_some());
}

#[test]
fn command_shift_p_toggles_the_page() {
    let mut rt = App::new(spec()).headless_runtime(WINDOW_SIZE, Env::new(true, 2.0));
    rt.frame(0.0);
    let shortcut = KeyEvent { key: Key::Command('p'), mods: Mods { cmd: true, shift: true, ..Mods::default() } };
    key(&mut rt, shortcut.clone());
    assert!(rt.state.pull_requests.open);
    key(&mut rt, shortcut);
    assert!(!rt.state.pull_requests.open);
}

#[test]
fn rows_land_in_main_groups_from_both_computers() {
    let fixture = FixtureSource::new();
    let rt = runtime(&fixture, scenes::list);
    let shown = rt.state.pull_requests_shown();
    let groups = group(shown);
    let ids: Vec<Group> = groups.iter().map(|(id, _)| *id).collect();
    assert!(ids.contains(&Group::Review), "{ids:?}");
    let review = &groups.iter().find(|(id, _)| *id == Group::Review).expect("review").1;
    assert!(review.iter().any(|row| row.url == PLAN_PICKER), "the paired computer's request is listed");
    assert!(rt.find(&row_key(LIVE_ACTIVITY)).is_some());
    assert!(rt.find(&format!("pr-row/{PLAN_PICKER}/computer")).is_some(), "a paired computer's row names it");
    assert!(rt.find(&format!("pr-row/{LIVE_ACTIVITY}/chat")).is_some(), "the Chat that opened it shows");
}

#[test]
fn search_and_state_filter_narrow_the_list() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scenes::search);
    let shown: Vec<u32> = rt.state.pull_requests_shown().iter().map(|row| row.number).collect();
    assert_eq!(shown, [209], "label:bug keeps the one labelled bug");
    rt.update(|s, _| {
        s.pull_requests.query = TextEdit::default();
        s.pull_requests_set_prefs(|prefs| prefs.filters.state = ListState::Merged);
    });
    rt.frame(2.0);
    let asked = fixture.settings_host().calls_of("pull-requests:list");
    assert_eq!(asked.last().map(|call| call.args.clone()), Some(json!([{ "state": "merged" }])));
    let mut numbers: Vec<u32> = rt.state.pull_requests_shown().iter().map(|row| row.number).collect();
    numbers.sort_unstable();
    assert_eq!(numbers, [80, 201]);
}

#[test]
fn a_row_opens_the_pr_panel_and_escape_closes_it_then_leaves() {
    let fixture = FixtureSource::new();
    let mut rt = App::new(spec()).headless_runtime(WINDOW_SIZE, Env::new(true, 2.0));
    rt.update(|s, _| {
        *s = State::on_fixture(fixture.clone());
        scenes::list(s);
    });
    rt.frame(0.0);
    press(&mut rt, &row_key(LIVE_ACTIVITY));
    assert_eq!(rt.state.pull_requests.selected.as_deref(), Some(LIVE_ACTIVITY));
    assert!(rt.find("pull-requests/pane").is_some());
    key(&mut rt, escape());
    assert!(rt.state.pull_requests.selected.is_none());
    assert!(rt.state.pull_requests.open);
    key(&mut rt, escape());
    assert!(!rt.state.pull_requests.open);
}

#[test]
fn the_panel_gives_the_chats_pr_pane_back_when_it_closes() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scenes::pane);
    assert_eq!(rt.state.review.pr.number, Some(214));
    press(&mut rt, "pull-requests/pane/close");
    assert!(rt.state.pull_requests.selected.is_none());
    assert_ne!(rt.state.review.pr.number, Some(214), "the Chat's own pane is back");
}

#[test]
fn opening_a_chat_from_a_row_leaves_the_page() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scenes::list);
    press(&mut rt, &format!("pr-row/{LIVE_ACTIVITY}/chat"));
    assert!(!rt.state.pull_requests.open);
    let title = rt.state.open.as_deref().and_then(|key| rt.state.sidebar.row(key)).map(|row| row.title.clone());
    assert_eq!(title.as_deref(), Some("Live Activity for rest timer"));
}

#[test]
fn review_for_me_sends_main_prompt_to_angelo_and_shows_it_reviewing() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scenes::list);
    press(&mut rt, &format!("pr-row/{PLAN_PICKER}/review-for-me"));
    let sent = fixture.settings_host().calls_of("orchestrator:send");
    assert_eq!(sent.len(), 1);
    let prompt = sent[0].args[0].as_str().unwrap_or_default();
    assert!(prompt.contains(PLAN_PICKER), "{prompt}");
    assert!(rt.state.pull_request_reviewing(PLAN_PICKER), "Angelo's routing task names the PR");
}

#[test]
fn the_palette_lists_pull_requests_and_back_to_chat_leaves_the_page() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scenes::list);
    let ids: Vec<String> = crate::palette::build::build(&rt.state).into_iter().map(|item| item.id).collect();
    assert!(ids.iter().any(|id| id == "back-to-chat"), "{ids:?}");
    assert!(!ids.iter().any(|id| id == "unread"), "the Chat's own commands stay off the page");
    rt.update(|s, tx| {
        let back = crate::palette::build::build(s).into_iter().find(|item| item.id == "back-to-chat").expect("back to chat");
        s.palette_run(back, tx);
    });
    rt.frame(2.0);
    assert!(!rt.state.pull_requests.open);
}

fn at_width(fixture: &FixtureSource, width: f32) -> Runtime<State> {
    let mut state = State::on_fixture(fixture.clone());
    scenes::list(&mut state);
    state.window_resized([width, WINDOW_SIZE.1]);
    let mut rt = Runtime::new(state, crate::workspace::view, (width, WINDOW_SIZE.1), Env::new(true, 2.0));
    rt.poll = spec().poll;
    rt.frame(0.0);
    rt
}

#[test]
fn a_long_title_truncates_and_keeps_review_for_me_inside_the_row() {
    let fixture = FixtureSource::new();
    for width in [WINDOW_SIZE.0, 900.0] {
        let rt = at_width(&fixture, width);
        let row = rt.presented(&row_key(PLAN_PICKER)).expect("row shown").0;
        let button = rt.presented(&format!("pr-row/{PLAN_PICKER}/review-for-me")).expect("button shown").0;
        assert!(button[0] + button[2] <= row[0] + row[2] - 16.0 + 0.5, "at {width}: button {button:?} spills out of row {row:?}");
    }
}

fn reviewing(fixture: &FixtureSource) {
    fixture.settings_host().call(crate::data::LOCAL, "fixture:pr-reviews", json!([])).unwrap();
}

fn tree(rt: &Runtime<State>) -> String {
    format!("{:?}", rt.accessibility_tree())
}

#[test]
fn the_review_agents_findings_count_on_open_rows_from_the_computer_that_reviewed() {
    let fixture = FixtureSource::new();
    reviewing(&fixture);
    let mut rt = runtime(&fixture, scenes::list);
    rt.frame(0.5);
    let asked: Vec<String> = fixture.settings_host().calls_of("pr-reviews:counts").into_iter().map(|call| call.computer).collect();
    assert!(asked.contains(&crate::data::LOCAL.to_string()) && asked.contains(&crate::data::fixture::HARBOR.to_string()), "{asked:?}");
    let findings = rt.state.pull_requests_findings();
    assert_eq!((findings[LIVE_ACTIVITY].open, findings[LIVE_ACTIVITY].high), (2, 1), "a dismissed finding isn't counted");
    assert_eq!(findings[PLAN_PICKER].source, crate::data::fixture::HARBOR);
    assert!(rt.find(&format!("pr-row/{LIVE_ACTIVITY}/findings")).is_some() && rt.find(&format!("pr-row/{PLAN_PICKER}/findings")).is_some());
    let tree = tree(&rt);
    assert!(tree.contains("2 findings") && tree.contains("1 finding"), "{tree}");
}

#[test]
fn without_the_review_agent_no_findings_are_read() {
    let fixture = FixtureSource::new();
    let rt = runtime(&fixture, scenes::list);
    assert!(fixture.settings_host().calls_of("pr-reviews:counts").is_empty());
    assert!(rt.find(&format!("pr-row/{LIVE_ACTIVITY}/findings")).is_none());
}

#[test]
fn the_panel_lists_the_report_and_fix_dismiss_and_restore_answer_it() {
    let fixture = FixtureSource::new();
    reviewing(&fixture);
    let mut rt = runtime(&fixture, scenes::findings);
    rt.frame(0.5);
    let read = fixture.settings_host().calls_of("pr-reviews:read");
    assert_eq!(
        read.last().map(|call| (call.computer.clone(), call.args.clone())),
        Some((crate::data::LOCAL.into(), json!([LIVE_ACTIVITY])))
    );
    assert!(tree(&rt).contains("Review findings · 2 findings"));
    assert!(tree(&rt).contains("Reviewed"));
    assert!(rt.find("pull-requests/finding/f3/restore").is_some(), "a dismissed finding offers Restore");
    press(&mut rt, "pull-requests/finding/f1/fix");
    assert_eq!(fixture.settings_host().calls_of("pr-reviews:fix")[0].args, json!([{ "url": LIVE_ACTIVITY, "id": "f1" }]));
    assert!(rt.find("pull-requests/finding/f1/fix").is_none(), "sent for a fix");
    press(&mut rt, "pull-requests/finding/f2/dismiss");
    let status = fixture.settings_host().calls_of("pr-reviews:set-status");
    assert_eq!(status[0].args, json!([{ "url": LIVE_ACTIVITY, "ids": ["f2"], "status": "dismissed" }]));
    assert!(rt.find("pull-requests/finding/f2/restore").is_some());
    press(&mut rt, "pull-requests/finding/f2/restore");
    assert!(rt.find("pull-requests/finding/f2/dismiss").is_some());
    press(&mut rt, "pull-requests/findings/toggle");
    assert!(rt.find("pull-requests/finding/f1").is_none(), "folded");
}

#[test]
fn a_review_that_changed_reads_the_counts_again() {
    let fixture = FixtureSource::new();
    reviewing(&fixture);
    let mut rt = runtime(&fixture, scenes::list);
    let before = fixture.settings_host().calls_of("pr-reviews:counts").len();
    fixture.recorder().push_with("pr-reviews:changed", json!({ "url": LIVE_ACTIVITY }));
    rt.frame(1.0);
    assert!(fixture.settings_host().calls_of("pr-reviews:counts").len() > before);
}

fn set_harbor(s: &mut State, state: crate::data::ComputerState) {
    let computers = &mut s.sidebar.data.computers.computers;
    computers.iter_mut().filter(|c| c.id.as_ref() == crate::data::fixture::HARBOR).for_each(|c| c.state = state);
}

#[test]
fn a_paired_computer_coming_back_online_has_its_list_read_again() {
    let fixture = FixtureSource::new();
    let harbor = crate::data::fixture::HARBOR;
    let set = set_harbor;
    let mut rt = runtime(&fixture, |s| {
        set_harbor(s, crate::data::ComputerState::Offline);
        scenes::list(s);
    });
    rt.frame(0.5);
    let reads = || fixture.settings_host().calls_of("pull-requests:list").into_iter().filter(|call| call.computer == harbor).count();
    assert_eq!(reads(), 0, "an offline computer isn't asked");
    rt.update(|s, _| set(s, crate::data::ComputerState::Online));
    rt.frame(1.0);
    assert_eq!(reads(), 1);
    rt.frame(2.0);
    assert_eq!(reads(), 1, "only once it comes back");
}

#[test]
fn every_author_on_the_page_gets_their_picture_from_the_source() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scenes::list);
    rt.frame(1.0);
    let authors: Vec<String> = rt.state.pull_requests_shown().iter().filter_map(|row| row.author.clone()).collect();
    assert!(!authors.is_empty());
    for author in &authors {
        let picture = rt.state.pull_requests.avatars.picture(author).unwrap_or_else(|| panic!("{author} has no picture"));
        assert_eq!(picture.size(), (40, 40));
    }
    assert_eq!(rt.state.pull_requests.avatars.loading(), 0);
}

#[test]
fn the_panel_draws_the_authors_and_reviewers_pictures() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scenes::pane);
    rt.frame(1.0);
    let pr = rt.state.review.pr.detail.ok().expect("the PR is read").clone();
    assert!(rt.state.pull_requests.avatars.picture(&pr.author).is_some(), "{}", pr.author);
    for reviewer in pr.reviewers.iter().filter(|reviewer| !reviewer.team) {
        assert!(rt.state.pull_requests.avatars.picture(&reviewer.login).is_some(), "{}", reviewer.login);
    }
}

#[test]
fn bots_and_teams_keep_their_initials_without_asking_github() {
    use super::avatars::{identicon, valid};
    assert!(valid("mira-okafor") && valid("a1"));
    for login in ["dependabot[bot]", "-lead", "trail-", "acme/platform", "", "a-very-long-login-that-github-would-never-accept"] {
        assert!(!valid(login), "{login}");
    }
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scenes::list);
    rt.update(|s, _| {
        if let Some(list) = s.pull_requests.lists.values_mut().find_map(|listing| listing.list.as_mut()) {
            list.items[0].author = Some("dependabot[bot]".into());
        }
    });
    rt.frame(1.0);
    assert!(rt.state.pull_requests.avatars.failed("dependabot[bot]"));
    assert!(rt.state.pull_requests.avatars.picture("dependabot[bot]").is_none());
    let (one, again, other) = (identicon("mira-okafor"), identicon("mira-okafor"), identicon("theo-lund"));
    assert!(one.fits());
    assert_eq!(one, again, "a login draws the same identicon every time");
    assert_ne!(one, other);
}
