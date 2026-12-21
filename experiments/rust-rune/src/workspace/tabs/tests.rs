use rune::{Env, Key, KeyEvent, Mods, Runtime};

use super::new_tab::{Launch, launches};
use super::scenes::{self, ALIGN, MAIN, PORT, chat_tab, key_of};
use super::set::Tab;
use super::{SAVE_DELAY, Tabs, sync};
use crate::app::{State, WINDOW_SIZE, spec};
use crate::platform::commands::Command;
use crate::platform::webview::{self, Recorder};
use crate::test_support::{click, cmd};
use crate::workspace::dock::PanelKind;
use crate::workspace::panel::browser::model::TabPatch;

thread_local! {
    static CLOCK: std::cell::Cell<f64> = const { std::cell::Cell::new(0.0) };
}

fn runtime(change: impl FnOnce(&mut State)) -> Runtime<State> {
    webview::set_host(Box::<Recorder>::default());
    let mut state = State::fixture();
    change(&mut state);
    let mut rt = Runtime::new(state, crate::workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.poll = spec().poll;
    rt.on_key = spec().on_key;
    step(&mut rt);
    rt
}

fn step(rt: &mut Runtime<State>) {
    let clock = CLOCK.with(|c| {
        c.set(c.get() + 2.0);
        c.get()
    });
    rt.update(|s, tx| {
        sync::poll(s, clock, tx);
    });
    rt.frame(clock);
    rt.frame(clock + 1.0);
}

fn ids(rt: &Runtime<State>) -> Vec<String> {
    rt.state.tabs.shown().map(|set| set.tabs.iter().map(|tab| tab.id()).collect()).unwrap_or_default()
}

fn front(rt: &Runtime<State>) -> Option<String> {
    sync::front(&rt.state).map(|tab| tab.id())
}

fn page_tab(rt: &Runtime<State>) -> String {
    ids(rt).into_iter().find(|id| id.starts_with("browser:")).expect("the family has a page tab")
}

fn open_is(rt: &Runtime<State>, title: &str) -> bool {
    rt.state.open.as_deref() == Some(key_of(&rt.state, title).as_str())
}

fn press(rt: &mut Runtime<State>, key: &str) {
    click(rt, key);
    step(rt);
}

fn key(rt: &mut Runtime<State>, event: KeyEvent) {
    rt.key(event);
    step(rt);
}

#[test]
fn the_strip_takes_the_title_place_and_its_panel_toggles() {
    let rt = runtime(scenes::family);
    let strip = rt.presented("tabs/strip").expect("the strip is drawn").0;
    assert_eq!(strip[0], super::view::strip_left(&rt.state));
    assert!(rt.find("corner/terminal").is_none(), "the Terminal is a drawer, not a corner button");
    assert!(rt.find("corner/browser").is_none(), "pages open as tabs");
    assert!(rt.find("corner/details").is_some());
    assert!(rt.find("tabs/new").is_some());
}

#[test]
fn subchats_follow_their_parent_and_an_agent_page_waits_unread() {
    let rt = runtime(scenes::family);
    let s = &rt.state;
    let page = page_tab(&rt);
    assert_eq!(ids(&rt), [chat_tab(s, MAIN), chat_tab(s, PORT), chat_tab(s, ALIGN), page.clone()]);
    assert_eq!(front(&rt), Some(chat_tab(s, MAIN)));
    assert!(rt.find(&format!("tabs/unread/{page}")).is_some());
    assert!(!rt.state.dock.is_open(PanelKind::Browser), "only a page tab shows the Browser");
}

#[test]
fn command_digits_pick_a_tab_and_nine_the_last() {
    let mut rt = runtime(scenes::family);
    key(&mut rt, cmd('2'));
    assert_eq!(front(&rt), Some(chat_tab(&rt.state, PORT)));
    assert!(open_is(&rt, PORT));
    key(&mut rt, cmd('9'));
    assert_eq!(front(&rt), Some(page_tab(&rt)));
    assert!(rt.state.dock.is_open(PanelKind::Browser));
    assert!(rt.state.browser.staged.is_some() && rt.state.browser.expanded, "the page shows over the Chat");
    assert!(rt.find("browser/tabs").is_none(), "the page tab stands for the Browser's own tab row");
}

#[test]
fn closing_the_tab_in_front_goes_back_to_the_left_one() {
    let mut rt = runtime(scenes::family);
    key(&mut rt, cmd('3'));
    assert!(open_is(&rt, ALIGN));
    let align = chat_tab(&rt.state, ALIGN);
    press(&mut rt, &format!("tabs/close/{align}"));
    assert!(!ids(&rt).contains(&align));
    assert_eq!(front(&rt), Some(chat_tab(&rt.state, PORT)));
    assert!(open_is(&rt, PORT));
}

#[test]
fn closing_the_main_chat_asks_first() {
    let mut rt = runtime(scenes::family);
    let main = chat_tab(&rt.state, MAIN);
    press(&mut rt, &format!("tabs/close/{main}"));
    assert!(rt.find("tabs/close-dialog").is_some());
    assert!(ids(&rt).contains(&main));
    press(&mut rt, "tabs/close-cancel");
    assert!(rt.state.tabs.confirm.is_none() && ids(&rt).contains(&main));
    press(&mut rt, &format!("tabs/close/{main}"));
    press(&mut rt, "tabs/close-confirm");
    assert!(!ids(&rt).contains(&main));
    assert!(rt.find("tabs/close-dialog").is_none());
}

#[test]
fn closing_a_page_tab_closes_the_page() {
    let mut rt = runtime(scenes::family);
    key(&mut rt, cmd('9'));
    let page = page_tab(&rt);
    press(&mut rt, &format!("tabs/close/{page}"));
    let main = key_of(&rt.state, MAIN);
    assert!(rt.state.browser.tabs.chat(&main).tabs.is_empty());
    assert!(!ids(&rt).contains(&page));
    assert!(!rt.state.dock.is_open(PanelKind::Browser));
    assert_eq!(front(&rt), Some(chat_tab(&rt.state, ALIGN)));
    assert!(rt.state.browser.staged.is_none());
}

#[test]
fn a_page_closed_outside_the_strip_brings_the_left_tab_forward_with_its_chat() {
    let mut rt = runtime(scenes::family);
    key(&mut rt, cmd('9'));
    let page = page_tab(&rt);
    let main = key_of(&rt.state, MAIN);
    let id = rt.state.browser.tabs.chat(&main).tabs[0].id.clone();
    rt.update(|s, _| s.browser.tabs.close_tab(&main, &id));
    step(&mut rt);
    step(&mut rt);
    assert!(!ids(&rt).contains(&page));
    assert_eq!(front(&rt), Some(chat_tab(&rt.state, ALIGN)));
    assert!(open_is(&rt, ALIGN));
    assert!(rt.state.browser.staged.is_none());
}

#[test]
fn a_page_closed_behind_a_new_chat_draft_leaves_the_draft_in_front() {
    let mut rt = runtime(scenes::family);
    key(&mut rt, cmd('9'));
    let main = key_of(&rt.state, MAIN);
    let id = rt.state.browser.tabs.chat(&main).tabs[0].id.clone();
    rt.update(|s, _| s.composer_open_new_chat());
    step(&mut rt);
    rt.update(|s, _| s.browser.tabs.close_tab(&main, &id));
    step(&mut rt);
    step(&mut rt);
    assert!(rt.state.composer.new_chat.is_some(), "the draft stays in front");
}

#[test]
fn close_window_closes_the_page_in_front_first() {
    let mut rt = runtime(scenes::family);
    key(&mut rt, cmd('9'));
    let page = page_tab(&rt);
    assert!(rt.state.tabs_close_front_page());
    step(&mut rt);
    assert!(!ids(&rt).contains(&page));
    assert!(open_is(&rt, ALIGN));
    assert!(!rt.state.tabs_close_front_page());
}

#[test]
fn the_browser_toggle_opens_a_page_tab() {
    let mut rt = runtime(scenes::family);
    rt.update(|s, tx| s.run_command(Command::ToggleBrowser, tx));
    step(&mut rt);
    let main = key_of(&rt.state, MAIN);
    let pages = &rt.state.browser.tabs.chat(&main).tabs;
    assert_eq!(pages.len(), 2);
    let tab = Tab::Browser { chat: chat_tab(&rt.state, MAIN)[5..].parse().unwrap(), page: pages[1].id.clone() };
    assert_eq!(front(&rt), Some(tab.id()));
    assert!(rt.state.dock.is_open(PanelKind::Browser));
}

#[test]
fn the_new_tab_lists_launches_and_changes_takes_its_place() {
    let mut rt = runtime(scenes::family);
    press(&mut rt, "tabs/new");
    assert!(front(&rt).is_some_and(|id| id.starts_with("new:")));
    assert!(rt.find("tabs/new-tab").is_some());
    let changes = launches(&rt.state).iter().position(|launch| *launch == Launch::Changes).expect("Changes is offered");
    press(&mut rt, &format!("tabs/new-tab/{changes}"));
    assert_eq!(front(&rt).as_deref(), Some("diff"));
    assert!(!ids(&rt).iter().any(|id| id.starts_with("new:")));
    assert!(rt.state.dock.is_open(PanelKind::Changes));
    assert!(rt.find("tabs/new-tab").is_none());
}

#[test]
fn browser_from_the_new_tab_opens_a_page_tab_in_front() {
    let mut rt = runtime(scenes::family);
    press(&mut rt, "tabs/new");
    let browser = launches(&rt.state).iter().position(|launch| *launch == Launch::Browser).unwrap();
    press(&mut rt, &format!("tabs/new-tab/{browser}"));
    assert!(!ids(&rt).iter().any(|id| id.starts_with("new:")));
    assert_eq!(ids(&rt).iter().filter(|id| id.starts_with("browser:")).count(), 2);
    assert!(front(&rt).is_some_and(|id| id.starts_with("browser:")) && front(&rt) != Some(page_tab(&rt)));
    assert!(rt.state.dock.is_open(PanelKind::Browser));
}

#[test]
fn arrows_and_enter_launch_from_the_new_tab() {
    let mut rt = runtime(scenes::family);
    press(&mut rt, "tabs/new");
    let changes = launches(&rt.state).iter().position(|launch| *launch == Launch::Changes).unwrap();
    for _ in 0..changes {
        key(&mut rt, KeyEvent { key: Key::Down, mods: Mods::default() });
    }
    key(&mut rt, KeyEvent { key: Key::Enter, mods: Mods::default() });
    assert_eq!(front(&rt).as_deref(), Some("diff"));
}

#[test]
fn the_sets_persist_as_main_saves_them() {
    let dir = std::env::temp_dir().join(format!("rune-tabs-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join(super::FILE_NAME);
    let mut state = State::fixture();
    *state.tabs = Tabs::load(Some(path.clone()));
    scenes::family(&mut state);
    let ws = state.tabs.current.clone().unwrap();
    let kept = state.tabs.set(&ws.key);
    assert!(!state.tabs.save_due(SAVE_DELAY / 2.0), "a change waits before it is written");
    assert!(state.tabs.save_due(SAVE_DELAY));
    let saved: serde_json::Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    assert!(saved[super::STORAGE_KEY].is_string(), "saved under main's key, as a string");
    assert_eq!(Tabs::load(Some(path)).set(&ws.key), kept);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn dragging_a_tab_left_moves_it() {
    let mut rt = runtime(scenes::family);
    let (port, align) = (chat_tab(&rt.state, PORT), chat_tab(&rt.state, ALIGN));
    let from = rt.find(&format!("tabs/tab/{align}")).unwrap();
    let onto = rt.presented(&format!("tabs/tab/{port}")).unwrap().0;
    let (tx, ty) = (onto[0] + 4.0, from.1);
    rt.pointer_move(from.0, from.1);
    rt.pointer_down(from.0, from.1);
    rt.frame(0.0);
    for n in 1..=8 {
        let f = n as f32 / 8.0;
        rt.pointer_move(from.0 + (tx - from.0) * f, ty);
        rt.frame(0.0);
    }
    rt.pointer_up(tx, ty);
    step(&mut rt);
    let order = ids(&rt);
    assert_eq!(order[1..3], [align.clone(), port]);
    assert_eq!(front(&rt), Some(align), "pressing a tab to drag it brings it forward");
}

#[test]
fn a_chat_tab_shows_its_card_after_a_rest() {
    let mut rt = runtime(scenes::family);
    let port = chat_tab(&rt.state, PORT);
    let (x, y) = rt.find(&format!("tabs/tab/{port}")).unwrap();
    rt.pointer_move(x, y);
    rt.frame(0.0);
    assert!(rt.find("tabs/card").is_none(), "the card waits");
    step(&mut rt);
    step(&mut rt);
    assert!(rt.find("tabs/card").is_some());
}

#[test]
fn typing_in_the_composer_leaves_the_strip_alone() {
    let mut rt = runtime(scenes::family);
    rt.update(|_, tx| tx.focus(crate::workspace::chat::composer::INPUT, true));
    rt.frame(100.0);
    let builds = crate::ui::zone::builds("tabs/strip");
    for (n, c) in "hello".chars().enumerate() {
        rt.key(KeyEvent { key: Key::Text(c.to_string()), mods: Mods::default() });
        rt.frame(101.0 + n as f64);
    }
    assert_eq!(crate::ui::zone::builds("tabs/strip"), builds);
}

#[test]
fn a_page_title_names_its_tab() {
    let mut rt = runtime(scenes::family);
    let page = page_tab(&rt);
    let id = page.rsplit(':').next().unwrap().to_owned();
    rt.update(move |s, _| {
        let patch = TabPatch { title: Some("Rune docs".into()), ..TabPatch::default() };
        s.browser.tabs.patch(&id, patch);
    });
    step(&mut rt);
    assert!(crate::test_support::tree(&rt).contains("Rune docs"));
}

fn launch_from_new_tab(rt: &mut Runtime<State>, launch: Launch) {
    press(rt, "tabs/new");
    let index = launches(&rt.state).iter().position(|candidate| *candidate == launch).unwrap();
    press(rt, &format!("tabs/new-tab/{index}"));
}

#[test]
fn terminal_launch_opens_the_drawer_below_the_tabs_instead_of_a_tab() {
    let mut rt = runtime(scenes::family);
    let before = rt.state.tabs.current.as_ref().map(|ws| rt.state.tabs.set(&ws.key).tabs.len());
    launch_from_new_tab(&mut rt, Launch::Terminal);
    let after = rt.state.tabs.current.as_ref().map(|ws| rt.state.tabs.set(&ws.key).tabs.len());
    assert_eq!(before, after, "a Terminal is not a Workspace tab");
    assert!(rt.find("terminal/section").is_some());
    assert!(rt.find("terminal/resize").is_some());
    assert!(rt.find("terminal/stage").is_none());
    assert_eq!(rt.state.terminals.sessions.len(), 1);
}

#[test]
fn paradise_launch_replaces_new_and_takes_the_workspace() {
    let mut rt = runtime(scenes::family);
    launch_from_new_tab(&mut rt, Launch::Paradise);
    let paradise = front(&rt).unwrap();
    assert!(paradise.ends_with(":canvas"));
    assert!(!ids(&rt).iter().any(|id| id.starts_with("new:")));
    let stage = rt.presented("designs/expanded").unwrap().0;
    assert_eq!(stage[0], crate::workspace::main_left(&rt.state));
    assert_eq!(stage[2], crate::workspace::dock_room(&rt.state));
    rt.update(|s, _| s.open_browser());
    step(&mut rt);
    assert!(rt.find("browser/tabs").is_none());
    press(&mut rt, "designs/expand");
    assert!(rt.find("designs/expanded").is_none());
    assert!(rt.find("designs/header").is_some());
    press(&mut rt, "designs/close");
    assert!(!ids(&rt).contains(&paradise));
    assert!(rt.find("designs/header").is_none());
}

#[test]
fn new_chat_launch_selects_the_current_worktree() {
    let mut rt = runtime(scenes::family);
    let key = key_of(&rt.state, MAIN);
    let (scope, id) = rt.state.sidebar.data.locate(&key).unwrap();
    let scope = &rt.state.sidebar.data.scopes[scope];
    let worktree = scope.state.worktree_of(scope.state.chat(id).unwrap()).unwrap();
    let path = worktree.path.clone();
    assert_ne!(path, scope.project.path);
    launch_from_new_tab(&mut rt, Launch::NewChat);
    assert!(rt.find("new-chat/tray").is_some());
    assert_eq!(rt.state.composer.new_chat.as_ref().unwrap().chosen().unwrap().path, path);
}

#[test]
fn undoing_done_from_a_tab_shows_back_in_its_tab_and_restores_it() {
    let mut rt = runtime(scenes::lone_chat);
    let chat = chat_tab(&rt.state, ALIGN);
    press(&mut rt, &format!("tabs/close/{chat}"));
    assert!(rt.accessibility_action("tabs/close-confirm", rune::accesskit::Action::Click, None));
    rt.frame(1.0 / 60.0);
    assert!(!ids(&rt).contains(&chat));
    assert!(rt.find("sidebar/toast").is_some());
    assert!(rt.a11y_json().contains("Moved to Done"));
    assert!(rt.accessibility_action("sidebar/toast-undo", rune::accesskit::Action::Click, None));
    rt.frame(1.0 / 60.0);
    assert!(ids(&rt).contains(&chat));
    assert!(rt.find("sidebar/toast").is_some());
    assert!(rt.a11y_json().contains("Back in its tab"));
}

#[test]
fn the_folded_row_carries_attention_and_reopens_the_front_chat() {
    let mut rt = runtime(scenes::family);
    let main = key_of(&rt.state, MAIN);
    let port = key_of(&rt.state, PORT);
    let align = key_of(&rt.state, ALIGN);
    let row = rt.state.sidebar.lists.entries.iter().filter_map(|entry| entry.row()).find(|row| row.key == main).unwrap();
    assert!(row.represents(&port) && row.represents(&align));
    assert!(row.unread);
    assert_eq!(row.mark, crate::logic::marks::ChatMark::Question);
    assert!(rt.presented(&main).is_some());
    assert!(rt.presented(&port).is_none());
    assert!(rt.presented(&align).is_none());

    key(&mut rt, cmd('2'));
    let elsewhere = key_of(&rt.state, "Release train v0.233");
    rt.update(|s, _| s.open_chat(&elsewhere));
    step(&mut rt);
    press(&mut rt, &main);
    assert!(open_is(&rt, PORT));
}

#[test]
fn a_vertical_wheel_moves_the_overflowing_strip_sideways() {
    let mut rt = runtime(scenes::overflow);
    let [x, y, w, h] = rt.presented("tabs/list").unwrap().0;
    let tab = format!("tabs/tab/{}", chat_tab(&rt.state, MAIN));
    let before = rt.presented(&tab).unwrap().0[0];
    rt.wheel_event(rune::WheelEvent::new(0.0, -40.0).at(x + w / 2.0, y + h / 2.0));
    rt.frame(0.0);
    assert!(rt.presented(&tab).unwrap().0[0] < before);
}

#[test]
fn dragging_at_the_edge_scrolls_under_a_stationary_pointer() {
    let mut rt = runtime(scenes::overflow);
    let [left, top, width, height] = rt.presented("tabs/list").unwrap().0;
    let tab = format!("tabs/tab/{}", chat_tab(&rt.state, MAIN));
    let from = rt.find(&tab).unwrap();
    let edge = (left + width - 4.0, top + height / 2.0);
    rt.pointer_move(from.0, from.1);
    rt.pointer_down(from.0, from.1);
    rt.frame(0.0);
    rt.pointer_move(edge.0, edge.1);
    rt.frame(1.0 / 60.0);
    let before = rt.presented("tabs/content").unwrap().0[0];
    for _ in 0..12 {
        rt.frame(1.0 / 60.0);
    }
    assert!(rt.presented("tabs/content").unwrap().0[0] < before);
    rt.pointer_up(edge.0, edge.1);
}

#[test]
fn a_link_tab_switches_chats_and_the_draft_can_return_to_its_set() {
    let mut rt = runtime(scenes::link);
    assert_eq!(ids(&rt).len(), 2);
    assert_eq!(front(&rt).as_deref(), Some("chat:1"));
    assert!(crate::test_support::tree(&rt).contains("Shared receipt layout"));
    let (x, y) = rt.find("tabs/tab/chat:2").expect("the other Link Chat has a tab");
    rt.pointer_move(x, y);
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    step(&mut rt);
    assert_eq!(rt.state.link.open.as_ref().unwrap().session, Some(2));
    rt.update(|s, tx| s.run_command(Command::NewChat, tx));
    step(&mut rt);
    assert!(rt.find("tabs/tab/draft").is_some());
    press(&mut rt, "tabs/close/draft");
    assert_eq!(rt.state.link.open.as_ref().unwrap().session, Some(2));
    assert!(rt.find("tabs/tab/draft").is_none());
}

#[test]
fn done_on_the_folded_row_moves_its_chats_as_one_step() {
    let mut rt = runtime(scenes::family);
    let main = key_of(&rt.state, MAIN);
    let port = key_of(&rt.state, PORT);
    rt.update(|s, _| s.sidebar_row_done(&main));
    step(&mut rt);
    assert!(rt.state.sidebar.lists.done.iter().any(|row| row.key == main));
    assert!(rt.state.sidebar.lists.done.iter().any(|row| row.key == port));
    rt.update(|s, _| assert!(s.sidebar_undo()));
    step(&mut rt);
    let row = rt.state.sidebar.lists.entries.iter().filter_map(|entry| entry.row()).find(|row| row.key == main).unwrap();
    assert!(row.represents(&port));
}
