//! The host's part of starting the window: the menu bar, links, the saved frame, the Dock badge and notification
//! clicks, on top of the window's own [`crate::app::spec`].

use rune::{App, Tx, WindowPlacement};

use super::deep_link::BUNDLE_SCHEME;
use super::keys::Keymap;
use super::notify::{SystemSink, install_clicks};
use super::window_state::{SavedWindow, WindowStateFile};
use crate::app::{MIN_WINDOW, State};
use crate::workspace::dock::Dock;
use crate::workspace::layout::Layout;

/// Where the dock keeps its panels' widths, apart from [`Layout`]'s file so neither writes over the other.
const DOCK_FILE: &str = "dock.json";

fn open_url(s: &mut State, url: &str, _: &mut Tx) {
    s.open_link(url);
}

fn quit(_: &mut State, _: &mut Tx) {
    super::webview::shutdown();
}

fn placed(s: &mut State, placement: WindowPlacement, _: &mut Tx) -> bool {
    s.placed(placement);
    false
}

/// `app` with the host's services. A saved frame that is too small isn't used; one that is off every display is
/// centred once the window can see the displays.
pub fn configure(app: App<State>) -> App<State> {
    let background = super::background();
    let keymap = Keymap::default();
    let mut app = super::menu::items(&keymap)
        .into_iter()
        .fold(app, App::menu_item)
        .standard_menus()
        .on_open_url(open_url)
        .on_placement(placed)
        .on_quit(quit);
    if background {
        app = app.accessory().open_inactive();
    }
    let handle = app.handle();
    let file = WindowStateFile::default_path().map(WindowStateFile::new);
    let saved = file.as_ref().and_then(WindowStateFile::load).filter(|saved| saved.fits(MIN_WINDOW));
    if let Some(saved) = saved {
        app = app.window_placement(saved.placement());
    }
    let dir = super::state_dir().filter(|_| !rune::is_headless());
    let waker = handle.clone();
    super::webview::install(move || waker.wake(), dir.clone());
    let waker = handle.clone();
    super::speech::install_wake(std::sync::Arc::new(move || waker.wake()));
    handle.update(move |s, _| {
        s.host.window_file = file;
        if let Some(dir) = dir {
            *s.browser = crate::workspace::panel::browser::BrowserState::load(Some(dir.join(crate::workspace::panel::browser::FILE_NAME)));
            *s.layout = Layout::load(Some(dir.join(crate::workspace::layout::FILE_NAME)));
            *s.tabs = crate::workspace::tabs::Tabs::load(Some(dir.join(crate::workspace::tabs::FILE_NAME)));
            *s.dock = Dock::new(Some(dir.join(DOCK_FILE)));
            s.angelo.side = crate::angelo::side::SidePanel::load(Some(dir.join(crate::angelo::side::FILE_NAME)));
            s.palette.file = Some(dir.join(crate::palette::RECENT_FILE));
            s.onboarding.remember_in(dir.join(crate::onboarding::INTRO_SEEN_FILE));
        }
        s.browser.held = !rune::is_headless();
        if std::env::var(crate::onboarding::FIXTURE_VAR).is_ok_and(|value| value == "first-launch") {
            crate::onboarding::scenes::first_launch_fixture(s);
        }
    });
    let ready = handle.clone();
    app.on_window(super::window::set).on_ready(move |_| {
        if let Some(saved) = saved
            && off_screen(&saved)
        {
            ready.update(|_, tx| tx.center_window());
        }
        if !background {
            drop(ready.register_url_scheme(BUNDLE_SCHEME));
            install_clicks(ready.clone());
        }
        ready.update(|s, _| {
            s.sync_attention(&mut SystemSink);
            s.browser.held = false;
        });
    })
}

fn off_screen(saved: &SavedWindow) -> bool {
    let displays: Vec<_> = rune::displays().into_iter().map(|display| (display.position, display.size)).collect();
    !displays.is_empty() && saved.restorable(&displays, MIN_WINDOW).is_none()
}
