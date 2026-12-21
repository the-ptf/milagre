//! One page's handlers: what Chromium tells the page's client becomes [`PageEvent`]s in the host's inbox, locked down
//! as main's `browser-guests.cjs` locks its `<webview>`s: only http(s), the blank page and agent-written pages load,
//! `mailto:` goes to the system, a new window becomes a tab, and ⌘L, ⌘R and ⌘W come back to the window.

use std::sync::{Arc, Mutex, PoisonError};

use cef::*;

use super::super::cdp::Bridge;
use super::super::errors::{ABORTED, load_error};
use super::super::own;
use super::super::{PageEvent, PageKey, Waker};
use super::artifact::ARTIFACT_SCHEME;
use crate::workspace::panel::browser::address::{BLANK, is_page_url};

/// What the pages said since the host last drained them.
pub type Inbox = Arc<Mutex<Vec<PageEvent>>>;

/// A page's last address, loading flag and history, to report them together.
#[derive(Clone, Debug, Default)]
struct Shown {
    url: String,
    loading: bool,
    back: bool,
    forward: bool,
}

/// Where a page's news goes.
#[derive(Clone)]
pub struct Sink {
    pub id: String,
    pub inbox: Inbox,
    pub wake: Waker,
    pub remote: bool,
    shown: Arc<Mutex<Shown>>,
}

impl Sink {
    pub fn new(id: &str, inbox: Inbox, wake: Waker, remote: bool) -> Sink {
        Sink { id: id.to_owned(), inbox, wake, remote, shown: Arc::default() }
    }

    fn push(&self, event: PageEvent) {
        self.inbox.lock().unwrap_or_else(PoisonError::into_inner).push(event);
        (self.wake)();
    }

    fn state(&self, change: impl FnOnce(&mut Shown)) {
        let shown = {
            let mut shown = self.shown.lock().unwrap_or_else(PoisonError::into_inner);
            change(&mut shown);
            shown.clone()
        };
        if shown.url.is_empty() {
            return;
        }
        self.push(PageEvent::State {
            id: self.id.clone(),
            url: shown.url,
            loading: shown.loading,
            back: shown.back,
            forward: shown.forward,
        });
    }
}

fn text(value: Option<&CefString>) -> String {
    value.map(ToString::to_string).unwrap_or_default()
}

fn main_frame(frame: Option<&mut Frame>) -> bool {
    frame.is_none_or(|frame| frame.is_main() != 0)
}

fn mailto(url: &str) -> bool {
    url.to_ascii_lowercase().starts_with("mailto:")
}

/// Whether a page may navigate to `url`.
pub fn allowed(url: &str) -> bool {
    is_page_url(url) || url.starts_with(ARTIFACT_SCHEME)
}

wrap_client! {
    pub struct PageClient {
        sink: Sink,
    }

    impl Client {
        fn life_span_handler(&self) -> Option<LifeSpanHandler> {
            Some(PageLifeSpan::new(self.sink.clone()))
        }

        fn load_handler(&self) -> Option<LoadHandler> {
            Some(PageLoad::new(self.sink.clone()))
        }

        fn display_handler(&self) -> Option<DisplayHandler> {
            Some(PageDisplay::new(self.sink.clone()))
        }

        fn request_handler(&self) -> Option<RequestHandler> {
            Some(PageRequests::new(self.sink.clone()))
        }

        fn keyboard_handler(&self) -> Option<KeyboardHandler> {
            Some(PageKeys::new(self.sink.clone()))
        }
    }
}

wrap_life_span_handler! {
    struct PageLifeSpan {
        sink: Sink,
    }

    impl LifeSpanHandler {
        fn on_before_popup(
            &self,
            _browser: Option<&mut Browser>,
            _frame: Option<&mut Frame>,
            _popup_id: ::std::os::raw::c_int,
            target_url: Option<&CefString>,
            _target_frame_name: Option<&CefString>,
            _target_disposition: WindowOpenDisposition,
            _user_gesture: ::std::os::raw::c_int,
            _popup_features: Option<&PopupFeatures>,
            _window_info: Option<&mut WindowInfo>,
            _client: Option<&mut Option<Client>>,
            _settings: Option<&mut BrowserSettings>,
            _extra_info: Option<&mut Option<DictionaryValue>>,
            _no_javascript_access: Option<&mut ::std::os::raw::c_int>,
        ) -> ::std::os::raw::c_int {
            let url = text(target_url);
            if is_page_url(&url) && url != BLANK {
                self.sink.push(PageEvent::NewWindow { id: self.sink.id.clone(), url });
            } else if mailto(&url) {
                self.sink.push(PageEvent::External { url });
            }
            1
        }

        fn do_close(&self, _browser: Option<&mut Browser>) -> ::std::os::raw::c_int {
            1
        }

        fn on_before_close(&self, _browser: Option<&mut Browser>) {
            super::closed();
        }
    }
}

wrap_load_handler! {
    struct PageLoad {
        sink: Sink,
    }

    impl LoadHandler {
        fn on_loading_state_change(
            &self,
            browser: Option<&mut Browser>,
            is_loading: ::std::os::raw::c_int,
            can_go_back: ::std::os::raw::c_int,
            can_go_forward: ::std::os::raw::c_int,
        ) {
            let url = browser.and_then(|browser| browser.main_frame()).map(|frame| CefString::from(&frame.url()).to_string());
            self.sink.state(|shown| {
                if let Some(url) = url.filter(|url| !url.is_empty()) {
                    shown.url = url;
                }
                shown.loading = is_loading != 0;
                shown.back = can_go_back != 0;
                shown.forward = can_go_forward != 0;
            });
        }

        fn on_load_error(
            &self,
            _browser: Option<&mut Browser>,
            frame: Option<&mut Frame>,
            error_code: Errorcode,
            error_text: Option<&CefString>,
            failed_url: Option<&CefString>,
        ) {
            let code = cef::sys::cef_errorcode_t::from(error_code) as i32;
            if !main_frame(frame) || code == ABORTED {
                return;
            }
            let error = load_error(code, &text(error_text), &text(failed_url), self.sink.remote);
            self.sink.push(PageEvent::Failed { id: self.sink.id.clone(), error });
        }
    }
}

wrap_display_handler! {
    struct PageDisplay {
        sink: Sink,
    }

    impl DisplayHandler {
        fn on_address_change(&self, _browser: Option<&mut Browser>, frame: Option<&mut Frame>, url: Option<&CefString>) {
            if main_frame(frame) {
                let url = text(url);
                self.sink.state(|shown| shown.url = url);
            }
        }

        fn on_title_change(&self, _browser: Option<&mut Browser>, title: Option<&CefString>) {
            self.sink.push(PageEvent::Title { id: self.sink.id.clone(), title: text(title) });
        }
    }
}

wrap_request_handler! {
    struct PageRequests {
        sink: Sink,
    }

    impl RequestHandler {
        fn on_before_browse(
            &self,
            _browser: Option<&mut Browser>,
            frame: Option<&mut Frame>,
            request: Option<&mut Request>,
            _user_gesture: ::std::os::raw::c_int,
            _is_redirect: ::std::os::raw::c_int,
        ) -> ::std::os::raw::c_int {
            let url = request.map(|request| CefString::from(&request.url()).to_string()).unwrap_or_default();
            if !main_frame(frame) || allowed(&url) {
                return 0;
            }
            if mailto(&url) {
                self.sink.push(PageEvent::External { url });
            }
            1
        }

        fn on_render_process_terminated(
            &self,
            _browser: Option<&mut Browser>,
            _status: TerminationStatus,
            _error_code: ::std::os::raw::c_int,
            _error_string: Option<&CefString>,
        ) {
            self.sink.push(PageEvent::Gone { id: self.sink.id.clone() });
        }
    }
}

/// `⌘` with no other modifier.
const COMMAND: u32 = 128;
const OTHER_MODIFIERS: u32 = 2 | 4 | 8;

wrap_keyboard_handler! {
    struct PageKeys {
        sink: Sink,
    }

    impl KeyboardHandler {
        fn on_pre_key_event(
            &self,
            _browser: Option<&mut Browser>,
            event: Option<&KeyEvent>,
            _os_event: *mut u8,
            _is_keyboard_shortcut: Option<&mut ::std::os::raw::c_int>,
        ) -> ::std::os::raw::c_int {
            let Some(event) = event else { return 0 };
            if event.type_ != KeyEventType::RAWKEYDOWN || event.modifiers & COMMAND == 0 || event.modifiers & OTHER_MODIFIERS != 0 {
                return 0;
            }
            let key = match event.windows_key_code {
                0x4C => PageKey::Address,
                0x52 => PageKey::Reload,
                0x57 => PageKey::Close,
                _ => return 0,
            };
            self.sink.push(PageEvent::Key { id: self.sink.id.clone(), key });
            1
        }
    }
}

wrap_dev_tools_message_observer! {
    pub struct PageDevTools {
        page: String,
        bridge: Arc<Bridge>,
    }

    impl DevToolsMessageObserver {
        fn on_dev_tools_message(&self, _browser: Option<&mut Browser>, message: Option<&[u8]>) -> ::std::os::raw::c_int {
            if let Some(message) = message {
                self.bridge.deliver(&self.page, message);
            }
            1
        }
    }
}

wrap_dev_tools_message_observer! {
    pub struct PageOwnDevTools {
        sink: Sink,
    }

    impl DevToolsMessageObserver {
        fn on_dev_tools_message(&self, _browser: Option<&mut Browser>, message: Option<&[u8]>) -> ::std::os::raw::c_int {
            let Some((token, result)) = message.and_then(own::answer) else { return 0 };
            self.sink.push(PageEvent::Cdp { id: self.sink.id.clone(), token, result });
            1
        }
    }
}
