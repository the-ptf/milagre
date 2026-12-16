use serde_json::{Value, json};

use super::feed::ChatPort;
use super::tests::{docked_on, runtime_on, step};
use crate::app::State;
use crate::data::{FixtureSource, LOCAL};
use crate::platform::webview;
use crate::workspace::dock::PanelKind;

/// `feed::fixture()`'s pages as the host lists them, with this window's own panel page the list leaves out.
pub fn streamed() -> Value {
    json!({
        "supported": true,
        "targets": [
            { "id": "chrome-1:page-1", "title": "Checkout · Storybook", "url": "http://localhost:6006/?path=/story/checkout", "browser": "Chrome", "source": "agent" },
            { "id": "brave-2:page-4", "title": "Pull requests", "url": "https://github.com/pulls", "browser": "Brave", "source": "attached" },
            { "id": "panel-0123456789abcdef01234567:AB", "title": "Own", "url": "http://localhost:5173/", "browser": "Milagre", "source": "panel" },
        ],
        "others": [{ "id": "arc-3", "browser": "Arc", "pages": 3, "title": "Design review" }],
    })
}

fn opened(fixture: &FixtureSource, list: Option<Value>) -> rune::Runtime<State> {
    docked_on(State::on_fixture(fixture.clone()), |s| {
        if let Some(list) = list {
            let key = (*s.open).clone().unwrap();
            s.settings_request("t", LOCAL, "fixture:browser-list", json!([key, list]), |_, _| {});
        }
    })
}

#[test]
fn the_open_chats_streamed_pages_come_from_the_host_and_attach_opens_the_new_one() {
    let fixture = FixtureSource::new();
    let mut rt = opened(&fixture, Some(streamed()));
    let key = (*rt.state.open).clone().unwrap();
    let asked = fixture.settings_host().calls_of("browser:list");
    assert_eq!(asked.last().unwrap().args, json!([{ "chatId": key }]));
    let feed = rt.state.browser.feed(&key).clone();
    assert_eq!(feed.targets.iter().map(|t| t.id.as_str()).collect::<Vec<_>>(), ["chrome-1:page-1", "brave-2:page-4"], "not its own panel");
    rt.update(|s, _| s.browser_attach("arc-3"));
    step(&mut rt);
    assert_eq!(fixture.settings_host().calls_of("browser:attach")[0].args, json!([{ "chatId": key, "browserId": "arc-3" }]));
    let feed = rt.state.browser.feed(&key);
    assert!(feed.attaching.is_none() && feed.others.is_empty());
    assert_eq!(rt.state.browser_tab().unwrap().url, "http://localhost:4173/", "the attached browser's page opens here");
    rt.update(|s, _| s.browser_detach("arc-3"));
    step(&mut rt);
    assert_eq!(rt.state.browser.feed(&key).others[0].id, "arc-3");
}

#[test]
fn an_open_panel_reads_its_list_again_every_fifteen_seconds() {
    let fixture = FixtureSource::new();
    let mut rt = opened(&fixture, None);
    let reads = || fixture.settings_host().calls_of("browser:list").len();
    let mut at = |clock: f64| {
        rt.update(|s, tx| {
            super::listed::poll(s, clock, tx);
        });
        reads()
    };
    let first = at(1000.0);
    assert_eq!(at(1014.0), first, "not before fifteen seconds");
    assert_eq!(at(1015.0), first + 1);
}

#[test]
fn the_chats_servers_follow_the_hosts_ports_pushes() {
    let fixture = FixtureSource::new();
    let mut rt = opened(&fixture, None);
    let key = (*rt.state.open).clone().unwrap();
    assert_eq!(fixture.settings_host().calls_of("agent:ports").len(), 1, "read once when the window starts");
    let vite = json!({ "port": 5173, "pid": 41, "command": "vite --port 5173", "address": "127.0.0.1" });
    fixture.recorder().push_with("agent:ports", json!({ key.clone(): [vite] }));
    step(&mut rt);
    assert_eq!(rt.state.browser.feed(&key).ports, [ChatPort { port: 5173, command: "vite --port 5173".into() }]);
    assert!(rt.find("browser/start").is_some());
    fixture.recorder().push_with("agent:ports", json!({}));
    step(&mut rt);
    assert!(rt.state.browser.feed(&key).ports.is_empty(), "a server that stopped leaves");
}

#[test]
fn an_agent_opens_and_closes_pages_in_a_chats_panel() {
    let fixture = FixtureSource::new();
    let mut rt = opened(&fixture, None);
    rt.update(|s, _| s.close_browser());
    step(&mut rt);
    let key = (*rt.state.open).clone().unwrap();
    fixture.recorder().push_with("browser-panel:open", json!({ "chatId": key, "url": "file:///etc/hosts" }));
    fixture.recorder().push_with("browser-panel:open", json!({ "chatId": key, "url": "http://localhost:3000/" }));
    step(&mut rt);
    let tab = rt.state.browser_tab().unwrap().clone();
    let page_tab = format!("browser:{}", rt.state.tabs.current.as_ref().and_then(|ws| ws.chat_of(&key)).unwrap());
    let set = rt.state.tabs.set(&rt.state.tabs.current.as_ref().unwrap().key);
    assert!(set.get(&format!("{page_tab}:{}", tab.id)).is_some(), "the agent's page waits as a tab of the open Chat");
    assert!(!rt.state.dock.is_open(PanelKind::Browser), "unread, behind the Chat, as main's");
    assert_eq!(tab.url, "http://localhost:3000/");
    assert!(rt.state.browser.tabs.opened_by_agent(&tab.id));
    assert_eq!(rt.state.browser.tabs.chat(&key).tabs.iter().filter(|t| t.url.starts_with("file:")).count(), 0);
    let offered = "0123456789ABCDEF0123456789ABCDEF";
    webview::recorded(|r| r.offered.push((offered.to_owned(), tab.id.clone())));
    let page = format!("panel-0123456789abcdef01234567:{offered}");
    fixture.recorder().push_with("browser-panel:close-page", json!({ "chatId": "/elsewhere:chat-1", "pageId": page }));
    step(&mut rt);
    assert_eq!(rt.state.browser_tab().unwrap().id, tab.id, "a close for another Chat's page leaves it");
    fixture.recorder().push_with("browser-panel:close-page", json!({ "chatId": key, "pageId": page }));
    step(&mut rt);
    assert!(rt.state.browser.tabs.chat(&key).tabs.iter().all(|t| t.id != tab.id));
    fixture.recorder().push_with("browser-panel:open", json!({ "chatId": key, "url": "https://example.com/" }));
    step(&mut rt);
    fixture.recorder().push_with("browser-panel:close-chat-pages", json!({ "chatId": key }));
    step(&mut rt);
    assert!(rt.state.browser.tabs.chat(&key).tabs.is_empty());
    assert!(!rt.state.dock.is_open(PanelKind::Browser));
}

fn closed_panel_reads(fixture: &FixtureSource) -> (rune::Runtime<State>, impl Fn() -> usize + '_) {
    let rt = runtime_on(State::on_fixture(fixture.clone()), |_| {});
    (rt, || fixture.settings_host().calls_of("browser:list").len())
}

fn poll_at(rt: &mut rune::Runtime<State>, clock: f64) {
    rt.update(|s, tx| {
        super::listed::poll(s, clock, tx);
    });
}

fn finish_steps(rt: &mut rune::Runtime<State>, done: usize) {
    rt.update(|s, _| {
        let step = |n: usize| crate::data::ChatStep { id: format!("s{n}").into(), ..crate::data::ChatStep::default() };
        let steps = (0..done).map(step).collect();
        s.model.edit_chat(|chat| chat.thread.run = Some(crate::data::AgentRun { steps, ..crate::data::AgentRun::default() }));
    });
}

#[test]
fn a_completed_step_reads_the_list_again_at_most_every_fifteen_seconds() {
    let fixture = FixtureSource::new();
    let (mut rt, reads) = closed_panel_reads(&fixture);
    finish_steps(&mut rt, 0);
    poll_at(&mut rt, 1000.0);
    let first = reads();
    assert!(!rt.state.browser.tabs.chat(rt.state.open.as_deref().unwrap()).open, "nothing watches the list");
    poll_at(&mut rt, 1030.0);
    assert_eq!(reads(), first, "a closed panel with nothing streamed isn't polled");
    finish_steps(&mut rt, 1);
    poll_at(&mut rt, 1031.0);
    assert_eq!(reads(), first + 1, "the last read is more than fifteen seconds old");
    finish_steps(&mut rt, 2);
    poll_at(&mut rt, 1032.0);
    finish_steps(&mut rt, 3);
    poll_at(&mut rt, 1040.0);
    assert_eq!(reads(), first + 1, "steps right after a read wait for fifteen seconds");
    poll_at(&mut rt, 1046.0);
    assert_eq!(reads(), first + 2, "and then read once");
    poll_at(&mut rt, 1080.0);
    assert_eq!(reads(), first + 2);
}

#[test]
fn the_window_coming_back_to_the_front_reads_the_list_again() {
    let fixture = FixtureSource::new();
    let (mut rt, reads) = closed_panel_reads(&fixture);
    poll_at(&mut rt, 1000.0);
    let first = reads();
    poll_at(&mut rt, 1001.0);
    assert_eq!(reads(), first);
    rt.update(|s, _| s.window_focused());
    poll_at(&mut rt, 1002.0);
    assert_eq!(reads(), first + 1);
    poll_at(&mut rt, 1003.0);
    assert_eq!(reads(), first + 1);
}

#[test]
fn opening_the_panel_with_no_tabs_shows_the_first_streamed_page_instead_of_a_blank_one() {
    let fixture = FixtureSource::new();
    let mut rt = runtime_on(State::on_fixture(fixture.clone()), |s| {
        let key = (*s.open).clone().unwrap();
        s.settings_request("t", LOCAL, "fixture:browser-list", json!([key, streamed()]), |_, _| {});
    });
    let key = (*rt.state.open).clone().unwrap();
    assert!(rt.state.browser.tabs.chat(&key).tabs.is_empty());
    rt.update(|s, _| s.browser_dismiss_target("chrome-1:page-1"));
    rt.update(|s, _| s.open_browser());
    step(&mut rt);
    let tabs: Vec<String> = rt.state.browser.tabs.chat(&key).tabs.iter().map(|tab| tab.url.clone()).collect();
    assert_eq!(tabs, ["https://github.com/pulls"], "the first page not dismissed, and no blank tab");
    assert!(rt.state.dock.is_open(PanelKind::Browser));

    let mut rt = runtime_on(State::on_fixture(FixtureSource::new()), |_| {});
    rt.update(|s, _| s.open_browser());
    let key = (*rt.state.open).clone().unwrap();
    assert!(rt.state.browser_tab().is_some_and(|tab| tab.blank()), "nothing streamed: a blank tab");
    assert_eq!(rt.state.browser.tabs.chat(&key).tabs.len(), 1);
}
