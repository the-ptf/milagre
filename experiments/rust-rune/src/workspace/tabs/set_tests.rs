use serde_json::json;

use super::set::*;

fn chat(id: u64) -> Tab {
    Tab::Chat { chat: id }
}

fn page(chat: u64, page: &str) -> Tab {
    Tab::Browser { chat, page: page.into() }
}

fn set_of(tabs: &[Tab], active: &str) -> TabSet {
    let mut set = TabSet::default();
    for tab in tabs {
        set.open(tab.clone(), false, None, Some(false));
    }
    set.select(active);
    set
}

fn ids(set: &TabSet) -> Vec<String> {
    set.tabs.iter().map(OpenTab::id).collect()
}

fn member(id: u64, parent: Option<u64>) -> Member {
    Member { id, parent, archived: false, done: false }
}

#[test]
fn tab_ids_match_main() {
    assert_eq!(Tab::New { id: "a".into() }.id(), "new:a");
    assert_eq!(chat(4).id(), "chat:4");
    assert_eq!(page(4, "p1").id(), "browser:4:p1");
    assert_eq!(Tab::Designs { chat: 4, page: "canvas".into() }.id(), "designs:4:canvas");
    assert_eq!(Tab::Terminal { chat: 4, terminal: "t".into() }.id(), "terminal:4:t");
    assert_eq!(Tab::Diff.id(), "diff");
    assert_eq!(Tab::Pr { number: 12 }.id(), "pr:12");
}

#[test]
fn a_tab_opened_behind_lands_unread_and_selecting_it_reads_it() {
    let mut set = set_of(&[chat(1)], "chat:1");
    set.open(page(1, "p"), false, None, None);
    assert_eq!(set.active.as_deref(), Some("chat:1"));
    assert!(set.get("browser:1:p").unwrap().unread);
    set.select("browser:1:p");
    assert!(!set.get("browser:1:p").unwrap().unread);
    assert_eq!(set.active.as_deref(), Some("browser:1:p"));
}

#[test]
fn the_first_tab_comes_to_the_front_even_unfocused() {
    let mut set = TabSet::default();
    set.open(chat(1), false, None, Some(false));
    assert_eq!(set.active.as_deref(), Some("chat:1"));
}

#[test]
fn open_after_places_the_tab_beside_its_anchor() {
    let mut set = set_of(&[chat(1), chat(2)], "chat:1");
    set.open(chat(3), true, Some("chat:1"), None);
    assert_eq!(ids(&set), ["chat:1", "chat:3", "chat:2"]);
}

#[test]
fn closing_the_front_tab_brings_its_left_neighbour_forward() {
    let mut set = set_of(&[chat(1), chat(2), chat(3)], "chat:2");
    set.close("chat:2");
    assert_eq!(set.active.as_deref(), Some("chat:1"));
    set.close("chat:1");
    assert_eq!(set.active.as_deref(), Some("chat:3"));
    set.close("chat:3");
    assert_eq!(set.active, None);
}

#[test]
fn closing_a_tab_behind_keeps_the_front_one() {
    let mut set = set_of(&[chat(1), chat(2), chat(3)], "chat:3");
    set.close("chat:1");
    assert_eq!(set.active.as_deref(), Some("chat:3"));
}

#[test]
fn replace_puts_the_pick_where_the_new_tab_was() {
    let mut set = set_of(&[chat(1), Tab::New { id: "n".into() }, chat(2)], "new:n");
    set.replace("new:n", Tab::Diff);
    assert_eq!(ids(&set), ["chat:1", "diff", "chat:2"]);
    assert_eq!(set.active.as_deref(), Some("diff"));
}

#[test]
fn moving_a_tab_reorders_the_strip() {
    let mut set = set_of(&[chat(1), chat(2), chat(3)], "chat:1");
    assert!(set.move_to("chat:1", 2));
    assert_eq!(ids(&set), ["chat:2", "chat:3", "chat:1"]);
    assert!(!set.move_to("chat:1", 9));
}

#[test]
fn close_others_keeps_the_tabs_that_stay() {
    let mut set = set_of(&[chat(1), chat(2), page(2, "p"), chat(3)], "chat:1");
    set.close_others("chat:2", |tab| tab.tab == chat(3));
    assert_eq!(ids(&set), ["chat:2", "chat:3"]);
    assert_eq!(set.active.as_deref(), Some("chat:2"));
}

#[test]
fn a_subchat_opens_after_its_family() {
    let set = set_of(&[chat(1), chat(2), chat(5)], "chat:1");
    let parent_of = |id| match id {
        2 => Some(1),
        _ => None,
    };
    assert_eq!(set.subchat_anchor(1, parent_of).as_deref(), Some("chat:2"));
    assert_eq!(set.subchat_anchor(7, parent_of), None);
}

#[test]
fn the_main_chat_is_the_oldest_live_one_outside_a_family() {
    let members = [member(5, None), member(3, Some(9)), member(7, Some(5))];
    assert_eq!(main_chat(&members), Some(3));
    let done = [Member { done: true, ..member(3, None) }, member(5, None)];
    assert_eq!(main_chat(&done), Some(5));
}

#[test]
fn closing_a_chat_tab_asks_or_sets_it_aside() {
    let members = [member(1, None), member(2, Some(1)), member(3, None)];
    assert_eq!(close_action(1, &members, false), CloseAction::ConfirmMain);
    assert_eq!(close_action(2, &members, true), CloseAction::Close);
    assert_eq!(close_action(3, &members, false), CloseAction::Done);
    assert_eq!(close_action(3, &members, true), CloseAction::ConfirmDone);
}

#[test]
fn lone_chats_get_quiet_tabs() {
    let mut set = set_of(&[chat(1)], "chat:1");
    set.with_lone_chats(&[member(1, None), member(2, Some(1)), member(3, None), member(4, None)], |id| id != 4);
    assert_eq!(ids(&set), ["chat:1", "chat:3"]);
    assert!(!set.get("chat:3").unwrap().unread);
    assert_eq!(set.active.as_deref(), Some("chat:1"));
}

#[test]
fn chats_gone_from_the_list_lose_their_tabs_and_pages() {
    let mut set = set_of(&[chat(1), chat(2), page(2, "p"), Tab::Diff], "browser:2:p");
    set.keep_listed(|id| id != 2);
    assert_eq!(ids(&set), ["chat:1", "diff"]);
    assert_eq!(set.active.as_deref(), Some("chat:1"));
}

#[test]
fn digits_pick_the_first_eight_and_the_last() {
    let tabs: Vec<Tab> = (1..=10).map(chat).collect();
    let set = set_of(&tabs, "chat:1");
    assert_eq!(set.shortcut_digit("chat:1"), Some(1));
    assert_eq!(set.shortcut_digit("chat:8"), Some(8));
    assert_eq!(set.shortcut_digit("chat:9"), None);
    assert_eq!(set.shortcut_digit("chat:10"), Some(9));
    assert_eq!(set.for_digit(9).map(OpenTab::id).as_deref(), Some("chat:10"));
    assert_eq!(set.for_digit(3).map(OpenTab::id).as_deref(), Some("chat:3"));
    let short = set_of(&[chat(1), chat(2)], "chat:1");
    assert_eq!(short.shortcut_digit("chat:2"), Some(2));
}

#[test]
fn stored_sets_round_trip_in_mains_shape() {
    let mut set = set_of(&[chat(1), page(1, "p")], "chat:1");
    set.set_beside("browser:1:p", true);
    let stored = vec![("/repo#wt:2".to_owned(), set.clone(), 5.0)];
    let value = to_json(&stored);
    assert_eq!(value["/repo#wt:2"]["tabs"][1], json!({"kind": "browser", "chatId": 1, "pageId": "p", "beside": true}));
    assert_eq!(parse(&value), stored);
}

#[test]
fn parse_drops_malformed_entries() {
    let value = json!({
        "a": {"tabs": [{"kind": "chat", "chatId": 1}, {"kind": "chat"}, {"kind": "nope"}], "active": "chat:9", "at": 1},
        "b": {"tabs": "x"},
    });
    let parsed = parse(&value);
    assert_eq!(parsed.len(), 1);
    assert_eq!(ids(&parsed[0].1), ["chat:1"]);
    assert_eq!(parsed[0].1.active.as_deref(), Some("chat:1"));
}

#[test]
fn prune_keeps_the_most_recent_non_empty_sets() {
    let one = set_of(&[chat(1)], "chat:1");
    let stored = vec![("a".to_owned(), one.clone(), 1.0), ("b".to_owned(), TabSet::default(), 9.0), ("c".to_owned(), one.clone(), 3.0)];
    let kept = prune(stored, 1);
    assert_eq!(kept.len(), 1);
    assert_eq!(kept[0].0, "c");
}

#[test]
fn the_strip_hides_only_while_drafting_with_no_tabs() {
    assert!(tab_strip_shown(&TabSet::default(), false));
    assert!(!tab_strip_shown(&TabSet::default(), true));
    assert!(tab_strip_shown(&set_of(&[chat(1)], "chat:1"), true));
}

#[test]
fn workspace_keys_match_main() {
    assert_eq!(workspace_key("/repo", Some(3), 9), "/repo#wt:3");
    assert_eq!(workspace_key("/repo", None, 9), "/repo#chat:9");
}
