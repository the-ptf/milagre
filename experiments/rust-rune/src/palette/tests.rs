use rune::{Env, Key, KeyEvent, Mods, Runtime};

use super::commands::{
    Action, ENTER_MESSAGES, Glyph, Item, START_CHAT, command_rows, filter_items, group_rows, recent_items, remember, remembered_id,
};
use super::search::{Searchable, edit_distance, search_messages};
use super::{Mode, view};
use crate::app::{State, WINDOW_SIZE};
use crate::test_support::{app_window as runtime, cmd, shift_cmd};

fn item(id: &str, label: &str, group: &str) -> Item {
    Item::new(id, label, group, Glyph::Settings, Action::Unported("test"))
}

fn message(id: u64, body: &str, chat: &str) -> Searchable {
    Searchable { id, chat: chat.into(), body: body.into() }
}

fn messages() -> Vec<Searchable> {
    vec![
        message(1, "Fix the simulator taps after Xcode Device Hub", "a"),
        message(2, "The relay worker deploys from apps/relay with wrangler", "b"),
        message(3, "Simulator viewer docks on the right", "c"),
        message(4, "Nothing related here", "a"),
    ]
}

fn ids(found: &[super::search::Match]) -> Vec<u64> {
    found.iter().map(|m| m.id).collect()
}

#[test]
fn matches_a_word_prefix_and_ranks_the_typed_phrase_first() {
    let found = search_messages(&messages(), "simulator taps", 50);
    assert_eq!(ids(&found), [1]);
    assert_eq!(found[0].term, "simulator taps");
    let (start, end) = found[0].highlight;
    assert_eq!(found[0].snippet.chars().skip(start).take(end - start).collect::<String>(), "simulator taps");
    assert_eq!(ids(&search_messages(&messages(), "simul", 50)), [3, 1]);
}

#[test]
fn tolerates_a_typo_in_longer_words_but_not_in_short_ones() {
    assert_eq!(ids(&search_messages(&messages(), "wrangelr", 50)), [2]);
    assert_eq!(ids(&search_messages(&messages(), "simulatr viewer", 50)), [3]);
    assert_eq!(ids(&search_messages(&messages(), "tap xcod", 50)), [1]);
    assert!(search_messages(&messages(), "hbu", 50).is_empty());
}

#[test]
fn every_query_word_must_match_and_the_term_is_the_bodys_own_text() {
    assert!(search_messages(&messages(), "relay simulator", 50).is_empty());
    assert_eq!(search_messages(&messages(), "WRANGLER", 50)[0].term, "wrangler");
    for short in ["", "a", "  ...  "] {
        assert!(search_messages(&messages(), short, 50).is_empty(), "{short:?}");
    }
}

#[test]
fn snippets_stay_short_and_mark_where_the_body_was_cut() {
    let long = format!("{}needle {}", "word ".repeat(60), "tail ".repeat(60));
    let found = search_messages(&[message(9, &long, "a")], "needle", 50);
    let snippet = &found[0].snippet;
    assert!(snippet.starts_with('…') && snippet.ends_with('…'));
    assert!(snippet.chars().count() < 120);
    let (start, end) = found[0].highlight;
    assert_eq!(snippet.chars().skip(start).take(end - start).collect::<String>(), "needle");
}

#[test]
fn edit_distance_counts_a_transposition_as_one_edit_and_reads_prefixes() {
    assert_eq!(edit_distance("wrangelr", "wrangler", 2, false), Some(1));
    assert_eq!(edit_distance("simulatr", "simulators", 2, true), Some(1));
    assert_eq!(edit_distance("abc", "xyz", 1, false), None);
}

#[test]
fn filtering_needs_every_word_and_hides_search_only_rows_until_typed() {
    let items = vec![
        item("theme", "Toggle theme", "Actions").words("dark light"),
        item("usage", "Usage", "Settings").search_only(),
        item("new", "New Chat", "Actions"),
    ];
    let shown: Vec<String> = filter_items(&items, "").into_iter().map(|i| i.id).collect();
    assert_eq!(shown, ["theme", "new"]);
    let found: Vec<String> = filter_items(&items, "toggle DARK").into_iter().map(|i| i.id).collect();
    assert_eq!(found, ["theme"]);
    assert_eq!(filter_items(&items, "usage").len(), 1);
    assert!(filter_items(&items, "settings").is_empty());
    assert_eq!(filter_items(&items, "actions").len(), 2);
}

#[test]
fn recent_rows_come_first_and_remember_keeps_five() {
    let items = vec![item("a", "A", "Actions"), item("b", "B", "Actions")];
    let recent = recent_items(&items, &["b".into(), "gone".into(), "a".into()]);
    assert_eq!(recent.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(), ["recent:b", "recent:a"]);
    assert!(recent.iter().all(|i| i.group == "Recent"));
    assert_eq!(remembered_id("recent:b"), "b");
    let ids: Vec<String> = ["1", "2", "3", "4", "5"].map(String::from).to_vec();
    assert_eq!(remember(&ids, "3"), ["3", "1", "2", "4", "5"]);
    assert_eq!(remember(&ids, "6"), ["6", "1", "2", "3", "4"]);
}

#[test]
fn nothing_matched_offers_a_new_chat_then_message_search() {
    let rows = command_rows("zzqx", Vec::new(), true, true);
    assert_eq!(rows.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(), [START_CHAT, ENTER_MESSAGES]);
    assert_eq!(rows[1].label, "Search messages for “zzqx”");
    let matched = command_rows("a", vec![item("a", "A", "Actions")], true, true);
    assert_eq!(matched.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(), ["a", ENTER_MESSAGES]);
    assert_eq!(command_rows("", Vec::new(), true, false).len(), 0);
}

#[test]
fn groups_keep_the_order_they_first_appear_in() {
    let groups = group_rows(vec![item("a", "A", "Actions"), item("b", "B", "Chats"), item("c", "C", "Actions")]);
    let names: Vec<&str> = groups.iter().map(|(name, _)| name.as_str()).collect();
    assert_eq!(names, ["Actions", "Chats"]);
    assert_eq!(groups[0].1.len(), 2);
}

#[test]
fn shortcut_labels_split_into_keys() {
    assert_eq!(view::shortcut_tokens("⇧⌘K"), ["⇧", "⌘", "K"]);
    assert_eq!(view::shortcut_tokens("Ctrl+Shift+K"), ["Ctrl", "Shift", "K"]);
}

#[test]
fn the_palette_lists_mains_actions_in_order() {
    let mut state = State::fixture();
    state.palette_show(Mode::Commands);
    let groups = state.palette_groups();
    let names: Vec<&str> = groups.iter().map(|(name, _)| name.as_str()).collect();
    assert!(names.contains(&"Chats"), "{names:?}");
    assert_eq!(names.last(), Some(&"Messages"));
    let ids: Vec<&str> = groups.iter().flat_map(|(_, items)| items.iter().map(|i| i.id.as_str())).collect();
    let at = |id: &str| ids.iter().position(|known| *known == id).unwrap_or_else(|| panic!("{id} missing from {ids:?}"));
    assert!(at("git") < at("new-chat"));
    assert!(at("new-chat") < at("open-project"));
    assert!(at("open-project") < at("pull-requests"));
}

#[test]
fn typing_a_chat_title_finds_the_chat() {
    let mut state = State::fixture();
    let title = state.sidebar.lists.entries.iter().find_map(|entry| entry.row()).map(|row| row.title.clone()).expect("a fixture Chat");
    state.palette_show(Mode::Commands);
    state.palette_type(&title);
    let rows: Vec<Item> = state.palette_groups().into_iter().flat_map(|(_, items)| items).collect();
    assert!(rows.iter().any(|row| row.label == title && row.group == "Chats"), "{rows:?}");
}

fn named(key: Key) -> KeyEvent {
    KeyEvent { key, mods: Mods::default() }
}

fn press(rt: &mut Runtime<State>, key: KeyEvent) {
    rt.key(key);
    rt.frame(1.0 / 60.0);
}

fn read<T>(rt: &mut Runtime<State>, f: impl FnOnce(&State) -> T) -> T {
    let mut out = None;
    rt.update(|s, _| out = Some(f(s)));
    out.expect("update ran")
}

fn selected(rt: &mut Runtime<State>) -> Option<usize> {
    read(rt, |s| s.palette_results().1)
}

#[test]
fn command_k_opens_and_escape_closes() {
    let mut rt = runtime();
    press(&mut rt, cmd('k'));
    assert!(read(&mut rt, |s| s.palette.open));
    assert_eq!(read(&mut rt, |s| s.palette.mode), Mode::Commands);
    press(&mut rt, named(Key::Escape));
    assert!(!read(&mut rt, |s| s.palette.open));
    press(&mut rt, cmd('k'));
    press(&mut rt, cmd('k'));
    assert!(!read(&mut rt, |s| s.palette.open));
}

#[test]
fn a_long_list_fills_the_palette_to_main_s_560() {
    let mut rt = runtime();
    press(&mut rt, cmd('k'));
    let palette = rt.presented("palette").expect("the palette").0;
    let input = rt.presented(super::INPUT).expect("the input").0;
    assert_eq!(palette[3], 560.0, "the 45 px input bar, the list and the 33 px key hints");
    assert!(input[1] + input[3] <= palette[1] + 45.0);
}

#[test]
fn arrows_wrap_and_enter_runs_the_row() {
    let mut rt = runtime();
    press(&mut rt, cmd('k'));
    assert_eq!(selected(&mut rt), Some(0));
    press(&mut rt, named(Key::Up));
    let count = read(&mut rt, |s| s.palette_results().0.len());
    assert_eq!(selected(&mut rt), Some(count - 1));
    press(&mut rt, named(Key::Down));
    press(&mut rt, named(Key::Down));
    assert_eq!(selected(&mut rt), Some(1));
    rt.update(|s, _| {
        s.palette_type("add repository workspace");
        s.palette_select("open-project");
    });
    press(&mut rt, named(Key::Enter));
    assert!(!read(&mut rt, |s| s.palette.open));
    assert!(read(&mut rt, |s| s.dialogs.add_project.is_some()));
    press(&mut rt, cmd('k'));
    let first = read(&mut rt, |s| s.palette_results().0.first().map(|row| row.id.clone()));
    assert_eq!(first.as_deref(), Some("recent:open-project"));
}

#[test]
fn command_shift_k_switches_to_messages_and_backspace_comes_back() {
    let mut rt = runtime();
    press(&mut rt, shift_cmd('k'));
    assert!(read(&mut rt, |s| s.palette.open));
    assert_eq!(read(&mut rt, |s| s.palette.mode), Mode::Messages);
    press(&mut rt, named(Key::Backspace));
    assert_eq!(read(&mut rt, |s| s.palette.mode), Mode::Commands);
    press(&mut rt, shift_cmd('k'));
    assert_eq!(read(&mut rt, |s| s.palette.mode), Mode::Messages);
    rt.update(|s, _| s.palette_type("the"));
    let rows = read(&mut rt, |s| s.palette_results().0);
    assert!(!rows.is_empty());
    assert!(rows.iter().all(|row| row.id.starts_with("hit:")), "{rows:?}");
}

#[test]
fn message_search_needs_two_letters() {
    let mut state = State::fixture();
    state.palette_show(Mode::Messages);
    state.palette_type("t");
    assert!(state.palette_results().0.is_empty());
}

fn wanted(query: &str, here: bool) -> super::host::Wanted {
    (query.into(), super::Filters { here, archived: false })
}

fn found(failed: &[&str]) -> crate::data::MessageSearch {
    crate::data::MessageSearch {
        hits: vec![crate::data::MessageHit {
            chat: "/work/app#3".into(),
            project: "app".into(),
            title: "Relay deploys".into(),
            archived: true,
            last_at: Some(crate::data::fixture::NOW - 5 * 60_000),
            message: 9,
            snippet: "the relay deploys".into(),
            highlight: (4, 9),
            term: "relay".into(),
        }],
        failed: failed.iter().map(|line| line.to_string()).collect(),
    }
}

#[test]
fn the_host_is_asked_once_a_query_settles_and_only_its_answer_to_the_query_on_screen_shows() {
    use super::host::{HostSearch, Timer};
    let mut host = HostSearch::default();
    assert_eq!(host.poll(Some(&wanted("re", false))).1, Timer::Arm);
    assert_eq!(host.poll(Some(&wanted("re", false))).1, Timer::Keep);
    assert_eq!(host.poll(Some(&wanted("relay", false))).1, Timer::Arm, "typing moves the wait");
    assert!(host.status(Some(&wanted("relay", false))).searching);
    host.ask(wanted("relay", false), crate::data::ready(Ok(found(&["Couldn't search gone: Open the Project first."]))), None);
    assert_eq!(host.poll(Some(&wanted("relay", false))).1, Timer::Keep);
    assert_eq!(host.answer(Some(&wanted("relay", false))).map(|found| found.hits.len()), Some(1));
    let status = host.status(Some(&wanted("relay", false)));
    assert!(!status.searching);
    assert_eq!(status.failed, ["Couldn't search gone: Open the Project first."]);
    assert!(host.answer(Some(&wanted("relay", true))).is_none(), "another filter waits for its own answer");
    assert!(host.status(Some(&wanted("relays", false))).searching);
    assert_eq!(host.poll(None).1, Timer::Cancel);
    host.ask(wanted("gone", false), crate::data::ready(Err(anyhow::anyhow!("the host stopped"))), None);
    assert_eq!(host.status(Some(&wanted("gone", false))).error.as_deref(), Some("the host stopped"));
}

#[test]
fn host_hits_name_their_chat_project_and_age_and_mark_an_archived_chat() {
    let now = crate::data::fixture::NOW;
    let everywhere = super::host::hit_items(&found(&[]), false, now);
    assert_eq!(everywhere[0].id, "hit:/work/app#9");
    assert_eq!(everywhere[0].label, "the relay deploys");
    assert_eq!(everywhere[0].detail.as_deref(), Some("Relay deploys · app · 5m"));
    assert_eq!(everywhere[0].highlight, Some((4, 9)));
    assert_eq!(everywhere[0].badge.as_deref(), Some(super::corpus::copy::ARCHIVED_BADGE));
    assert!(matches!(&everywhere[0].action, Action::Message(chat, term) if chat == "/work/app#3" && term == "relay"));
    let here = super::host::hit_items(&found(&[]), true, now);
    assert_eq!(here[0].detail.as_deref(), Some("Relay deploys · 5m"));
}

#[test]
fn with_no_command_matching_the_host_searches_this_projects_messages() {
    let fixture = crate::data::FixtureSource::new();
    fixture.recorder().answer_searches(Some(found(&[])));
    let mut rt = Runtime::new(State::on_fixture(fixture), crate::workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.update(|s, _| {
        s.palette_show(Mode::Commands);
        s.palette_type("zzqx relay");
        s.palette_search_poll();
    });
    let ids = |state: &State| state.palette_results().0.into_iter().map(|item| item.id).collect::<Vec<_>>();
    assert_eq!(ids(&rt.state), [ENTER_MESSAGES], "no new Chat row while the host searches");
    rt.update(|s, tx| {
        crate::ui::timers::poll(s, |s| &mut s.timers, 1.0, tx);
    });
    assert_eq!(ids(&rt.state), ["message:9", ENTER_MESSAGES]);
    let rows = rt.state.palette_results().0;
    assert_eq!(rows[0].detail.as_deref(), Some("Relay deploys"));
    assert!(matches!(&rows[0].action, Action::Message(chat, term) if chat == "/work/app#3" && term == "relay"));
    rt.update(|s, _| s.palette_type("zzqx"));
    assert_eq!(ids(&rt.state), [ENTER_MESSAGES], "a new query waits for its own answer");
}

#[test]
fn a_window_that_searches_its_own_messages_never_asks_the_host() {
    let mut state = State::fixture();
    state.palette_show(Mode::Messages);
    state.palette_type("the");
    assert!(!state.palette_search_poll());
    assert_eq!(state.palette_search_status(), super::host::Status::default());
    assert!(!state.palette_results().0.is_empty());
}
