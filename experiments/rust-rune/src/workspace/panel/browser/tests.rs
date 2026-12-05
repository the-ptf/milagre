use rune::{Env, Key, KeyEvent, Mods, Runtime};

use super::*;
use crate::app::{WINDOW_SIZE, spec};
use crate::platform::webview::Recorder;
use crate::workspace;

fn runtime(change: impl FnOnce(&mut State)) -> Runtime<State> {
    runtime_on(State::fixture(), change)
}

pub(super) fn runtime_on(mut state: State, change: impl FnOnce(&mut State)) -> Runtime<State> {
    webview::set_host(Box::<Recorder>::default());
    change(&mut state);
    let mut rt = Runtime::new(state, workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.poll = spec().poll;
    step(&mut rt);
    rt
}

thread_local! {
    static CLOCK: std::cell::Cell<f64> = const { std::cell::Cell::new(0.0) };
}

pub(super) fn step(rt: &mut Runtime<State>) {
    let clock = CLOCK.with(|c| {
        c.set(c.get() + 2.0);
        c.get()
    });
    rt.update(|s, tx| {
        poll(s, clock, tx);
    });
    rt.frame(clock);
    rt.frame(clock + 1.0);
}

fn rect(rt: &Runtime<State>, key: &str) -> [f32; 4] {
    rt.presented(key).unwrap_or_else(|| panic!("{key} is not drawn")).0
}

fn press(rt: &mut Runtime<State>, key: &str) {
    let (x, y) = rt.find(key).unwrap_or_else(|| panic!("{key} is not drawn"));
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    step(rt);
}

fn specs() -> Vec<WebSpec> {
    webview::recorded(|r| r.specs.clone()).unwrap()
}

fn commands() -> Vec<(String, PageCommand)> {
    webview::recorded(|r| std::mem::take(&mut r.commands)).unwrap()
}

fn event(e: PageEvent) {
    webview::recorded(|r| r.events.push(e));
}

fn load(rt: &mut Runtime<State>, url: &str) -> String {
    rt.update(|s, _| s.open_in_browser_panel(url));
    step(rt);
    rt.state.browser_tab().unwrap().id.clone()
}

#[test]
fn the_card_draws_main_s_rows_over_the_page_slot() {
    let rt = runtime(State::open_browser);
    let card = rect(&rt, "dock/browser");
    let tabs = rect(&rt, "browser/tab-row");
    let toolbar = rect(&rt, "browser/toolbar");
    let page = rect(&rt, "browser/page");
    assert_eq!(card[2], 440.0, "the default width");
    assert_eq!([tabs[1], tabs[3]], [card[1], 40.0]);
    assert_eq!([toolbar[1], toolbar[3]], [card[1] + 40.0, 40.0]);
    assert_eq!(page[1], card[1] + 80.0);
    assert!((page[1] + page[3] - (card[1] + card[3])).abs() < 0.5, "the page runs to the card's foot");
    assert_eq!(rect(&rt, "browser/address-box")[3], 28.0);
    assert!(rt.find("browser/start").is_some(), "a blank tab shows the start page");
    assert!(specs().is_empty(), "a blank tab has no page");
}

#[test]
fn an_address_typed_and_entered_loads_in_the_front_tab() {
    let mut rt = runtime(State::open_browser);
    press(&mut rt, ADDRESS_KEY);
    rt.key(KeyEvent::from(Key::Text("localhost:3000/x".into())));
    rt.key(KeyEvent { key: Key::Enter, mods: Mods::default() });
    step(&mut rt);
    let tab = rt.state.browser_tab().unwrap().clone();
    assert_eq!(tab.url, "http://localhost:3000/x");
    assert!(tab.loading);
    let page = rect(&rt, "browser/page");
    let [spec] = specs().try_into().unwrap();
    assert_eq!(spec.id, tab.id);
    assert_eq!(spec.source, WebSource::Url(tab.url.clone()));
    assert_eq!(spec.session, Session::this_computer());
    assert_eq!(spec.rect, page);
    assert!(spec.visible);
    assert_eq!(spec.radius, RADIUS_WINDOW);
    assert!(commands().contains(&(tab.id.clone(), PageCommand::Focus)), "the page takes the keyboard");
    assert_eq!(rt.state.browser.address.text, "http://localhost:3000/x");
    assert!(rt.find("browser/stand-in").is_some(), "headless runs hold the page's place");
}

#[test]
fn no_page_opens_before_the_first_frame_is_on_screen() {
    let mut rt = runtime(|s| {
        s.open_browser();
        s.browser.held = true;
    });
    rt.update(|s, _| s.open_in_browser_panel("http://localhost:3000/"));
    step(&mut rt);
    assert!(specs().is_empty(), "Chromium waits for the window");
    rt.update(|s, _| s.browser.held = false);
    step(&mut rt);
    assert!(specs()[0].visible, "and opens the page once it is up");
}

#[test]
fn a_page_open_at_launch_waits_for_the_first_frame_too() {
    let mut rt = runtime(|s| {
        s.open_browser();
        s.open_in_browser_panel("http://localhost:3000/");
        s.browser.held = true;
    });
    assert!(rt.presented("browser/page").is_some(), "the page's slot was laid out");
    assert!(specs().is_empty(), "laying out its slot doesn't start Chromium");
    rt.update(|s, _| s.browser.held = false);
    step(&mut rt);
    assert!(specs()[0].visible, "and the page opens once the window is up");
}

#[test]
fn a_page_hides_while_anything_draws_over_it() {
    let mut rt = runtime(State::open_browser);
    load(&mut rt, "http://localhost:3000/");
    assert!(specs()[0].visible);
    let overlays: [fn(&mut State); 8] = [
        |s| s.surfaces.open("composer/model-chip"),
        |s| s.settings.open = true,
        crate::workspace::sidebar::scenes::menu,
        |s| s.chat_column.preview = Some("shot.png".into()),
        |s| s.palette.open = true,
        |s| s.dialogs.open_add_project(),
        |s| s.terminals.confirm_link = Some("https://milagre.cloud".into()),
        |s| s.notices.notes = Some("0.300.0".into()),
    ];
    for open in overlays {
        rt.update(|s, _| open(s));
        step(&mut rt);
        assert!(!specs()[0].visible, "hidden under an overlay");
        rt.update(|s, _| {
            s.surfaces.close();
            s.settings.open = false;
            s.sidebar.menu = None;
            s.chat_column.preview = None;
            s.palette.open = false;
            s.dialogs.add_project = None;
            s.terminals.confirm_link = None;
            s.notices.notes = None;
        });
        step(&mut rt);
        assert!(specs()[0].visible, "back when it closes");
    }
    rt.update(|s, _| s.close_browser());
    step(&mut rt);
    let [spec] = specs().try_into().unwrap();
    assert!(!spec.visible, "a hidden panel keeps its page alive, off screen");
}

#[test]
fn the_page_follows_its_card_as_it_resizes_and_maximizes() {
    let mut rt = runtime(State::open_browser);
    load(&mut rt, "http://localhost:3000/");
    rt.update(|s, _| s.dock.set_width(PanelKind::Browser, 600.0));
    step(&mut rt);
    let page = rect(&rt, "browser/page");
    assert_eq!(specs()[0].rect, page);
    assert_eq!(page[2], rect(&rt, "dock/browser")[2]);
    assert!(page[2] > 440.0, "wider than before");
    press(&mut rt, "browser/maximize");
    assert!(rt.state.browser.expanded);
    let page = rect(&rt, "browser/page");
    assert_eq!(page[0], workspace::main_left(&rt.state), "maximized, it covers the Chat");
    assert_eq!(specs()[0].rect, page);
}

#[test]
fn what_a_page_does_comes_back_to_its_tab() {
    let mut rt = runtime(State::open_browser);
    let id = load(&mut rt, "http://localhost:3000/");
    event(PageEvent::State { id: id.clone(), url: "http://localhost:3000/next".into(), loading: false, back: true, forward: false });
    event(PageEvent::Title { id: id.clone(), title: "Next".into() });
    step(&mut rt);
    let tab = rt.state.browser_tab().unwrap().clone();
    assert_eq!((tab.url.as_str(), tab.title.as_str(), tab.loading, tab.can_go_back), ("http://localhost:3000/next", "Next", false, true));
    assert_eq!(rt.state.browser.address.text, "http://localhost:3000/next", "the bar follows the page");
    event(PageEvent::NewWindow { id: id.clone(), url: "http://localhost:3000/popup".into() });
    step(&mut rt);
    assert_eq!(rt.state.browser_tab().unwrap().url, "http://localhost:3000/popup", "a popup opens as a tab");
    let popup = rt.state.browser_tab().unwrap().id.clone();
    event(PageEvent::Key { id: popup.clone(), key: PageKey::Close });
    step(&mut rt);
    assert_eq!(rt.state.browser_tab().unwrap().id, id, "⌘W in a page closes its tab");
    event(PageEvent::Failed { id: id.clone(), error: "Nothing is answering at localhost:3000. Is the server running?".into() });
    step(&mut rt);
    assert!(rt.find("browser/error").is_some());
    assert!(specs().is_empty(), "a page that didn't load is set aside");
    press(&mut rt, "browser/try-again");
    assert!(rt.state.browser_tab().unwrap().error.is_none());
    assert_eq!(specs().len(), 1);
}

#[test]
fn the_toolbar_drives_the_front_page() {
    let mut rt = runtime(State::open_browser);
    let id = load(&mut rt, "http://localhost:3000/");
    event(PageEvent::State { id: id.clone(), url: "http://localhost:3000/".into(), loading: false, back: true, forward: true });
    step(&mut rt);
    commands();
    press(&mut rt, "browser/back");
    press(&mut rt, "browser/forward");
    press(&mut rt, "browser/reload");
    assert_eq!(commands(), [(id.clone(), PageCommand::Back), (id.clone(), PageCommand::Forward), (id.clone(), PageCommand::Reload)]);
    step(&mut rt);
    press(&mut rt, "browser/reload");
    assert_eq!(commands(), [(id, PageCommand::Stop)], "Reload turns into Stop while the page loads");
}

#[test]
fn tabs_open_close_and_reopen_as_main_s_do() {
    let mut rt = runtime(State::open_browser);
    let first = load(&mut rt, "http://localhost:3000/");
    press(&mut rt, "browser/new");
    assert!(rt.state.browser_tab().unwrap().blank());
    assert!(rt.state.browser.address.focused, "a new page takes the keyboard");
    press(&mut rt, &format!("browser/tab/{first}/select"));
    assert_eq!(rt.state.browser_tab().unwrap().id, first);
    press(&mut rt, &format!("browser/tab/{first}/close"));
    let blank = rt.state.browser_tab().unwrap().id.clone();
    rt.update(|s, _| s.browser_close_tab(&blank));
    step(&mut rt);
    assert!(!rt.state.dock.is_open(PanelKind::Browser), "the last tab closes the panel");
    assert!(rt.state.browser_reopen_closed());
    step(&mut rt);
    assert!(rt.state.dock.is_open(PanelKind::Browser));
    assert_eq!(rt.state.browser_tab().unwrap().url, "http://localhost:3000/");
}

#[test]
fn streamed_pages_open_here_and_leave_the_row() {
    let mut rt = runtime(|s| {
        s.open_browser();
        let key = (*s.open).clone().unwrap();
        s.settings_request(
            "t",
            crate::data::LOCAL,
            "fixture:browser-list",
            serde_json::json!([key, super::listed_tests::streamed()]),
            |_, _| {},
        );
    });
    assert!(rt.find("browser/target/chrome-1:page-1").is_some());
    press(&mut rt, "browser/target/chrome-1:page-1/view");
    assert_eq!(rt.state.browser_tab().unwrap().url, "http://localhost:6006/?path=/story/checkout");
    assert!(rt.find("browser/target/chrome-1:page-1").is_none(), "open as a tab, it leaves the streamed pages");
    rt.update(|s, _| s.browser_dismiss_target("brave-2:page-4"));
    step(&mut rt);
    assert!(rt.find("browser/target/brave-2:page-4").is_none());
}

#[test]
fn each_chat_keeps_its_own_panel() {
    let mut rt = runtime(State::open_browser);
    let first = (*rt.state.open).clone().unwrap();
    load(&mut rt, "http://localhost:3000/");
    let other = rt.state.model.rows.iter().map(|row| row.key.clone()).find(|key| *key != first && !remote(key)).unwrap();
    rt.update(|s, _| s.open_chat(&other));
    step(&mut rt);
    assert!(!rt.state.dock.is_open(PanelKind::Browser), "a Chat without a panel shows none");
    assert!(!specs()[0].visible, "the other Chat's page stays alive, hidden");
    rt.update(|s, _| s.open_chat(&first));
    step(&mut rt);
    assert!(rt.state.dock.is_open(PanelKind::Browser));
    assert!(specs()[0].visible);
}

#[test]
fn eight_pages_stay_alive() {
    let mut rt = runtime(State::open_browser);
    for port in 3000..3010 {
        load(&mut rt, &format!("http://localhost:{port}/"));
    }
    let ids: Vec<String> = specs().into_iter().map(|spec| spec.id).collect();
    assert_eq!(ids.len(), LIVE_PAGES);
    assert_eq!(ids[0], rt.state.browser_tab().unwrap().id, "the front page first");
}

#[test]
fn a_chat_on_another_computer_loads_through_it_in_its_own_session() {
    let mut browsers = BrowserState::default();
    assert!(!remote("/fixture/app:chat-1"));
    let key = "box-1|/fixture/app:chat-9";
    assert!(remote(key));
    let tab = BrowserTab { id: "t".into(), url: "http://localhost:3000/".into(), ..BrowserTab::default() };
    let error = browsers.page_error(key, &tab).unwrap();
    assert!(error.starts_with("This page goes through its computer, which can't be reached: "), "{error}");
    let computer = crate::logic::identity::scopes::computer_of_key(key).to_owned();
    browsers.proxies.insert(computer.clone(), Ok(41000));
    assert_eq!(browsers.session(key), Ok(Session::computer(&computer, Some(41000))));
    assert_ne!(browsers.session(key).unwrap().dir_name(), Session::this_computer().dir_name());
    assert!(browsers.page_error(key, &tab).is_none());
}

#[test]
fn a_remote_chat_s_pages_ask_the_host_for_their_computer_s_route() {
    let key = "box-1|/fixture/app:chat-9";
    let mut rt = runtime(|s| {
        s.browser.tabs.open_tab(key, "http://localhost:3000/", false, false);
    });
    step(&mut rt);
    let route = rt.state.browser.proxies.get("box-1").cloned().expect("asked for box-1's route");
    assert!(route.unwrap_err().contains("box-1"));
    assert!(!rt.state.browser.proxies.contains_key(crate::data::LOCAL));
}

#[test]
fn signing_out_clears_one_computer_s_session() {
    let mut rt = runtime(|_| {});
    rt.update(|s, _| s.browser_sign_out(crate::data::LOCAL));
    assert_eq!(webview::recorded(|r| r.cleared.clone()).unwrap(), [Session::this_computer()]);
}

#[test]
fn tabs_survive_a_relaunch() {
    let path = std::env::temp_dir().join(format!("milagre-rune-browser-{}.json", std::process::id()));
    let _ = std::fs::remove_file(&path);
    let mut rt = runtime(|s| *s.browser = BrowserState::load(Some(path.clone())));
    rt.update(|s, _| s.open_browser());
    step(&mut rt);
    let id = load(&mut rt, "http://localhost:3000/");
    let key = (*rt.state.open).clone().unwrap();
    let again = BrowserState::load(Some(path.clone()));
    let chat = again.tabs.chat(&key);
    assert!(chat.open);
    assert_eq!(chat.active.as_deref(), Some(id.as_str()));
    assert_eq!(chat.active_tab().unwrap().url, "http://localhost:3000/");
    let _ = std::fs::remove_file(&path);
}
