//! The Chromium application every process of the app shares (the app's own and each helper): the artifact protocol
//! registered everywhere, the browser process's switches, and the external message pump.

use cef::*;

use super::artifact::ARTIFACT_SCHEME;

/// `MILAGRE_RUNE_KEYCHAIN=1` keeps the cookie key in the macOS Keychain (as "Milagre Rune Safe Storage"); otherwise
/// Chromium's mock keychain is used, so a dev run never prompts for the Keychain.
pub const KEYCHAIN_VAR: &str = "MILAGRE_RUNE_KEYCHAIN";

wrap_app! {
    pub struct PanelApp;

    impl App {
        fn on_before_command_line_processing(&self, process_type: Option<&CefString>, command_line: Option<&mut CommandLine>) {
            let browser = process_type.is_none_or(|kind| kind.to_string().is_empty());
            let Some(line) = command_line.filter(|_| browser) else { return };
            if !std::env::var(KEYCHAIN_VAR).is_ok_and(|value| value == "1") {
                line.append_switch(Some(&"use-mock-keychain".into()));
            }
            line.append_switch(Some(&"disable-background-networking".into()));
        }

        fn on_register_custom_schemes(&self, registrar: Option<&mut SchemeRegistrar>) {
            if let Some(registrar) = registrar {
                let options = *SchemeOptions::STANDARD.as_ref() as i32 | *SchemeOptions::SECURE.as_ref() as i32;
                registrar.add_custom_scheme(Some(&ARTIFACT_SCHEME.into()), options);
            }
        }

        fn browser_process_handler(&self) -> Option<BrowserProcessHandler> {
            Some(PanelProcess::new())
        }
    }
}

wrap_browser_process_handler! {
    struct PanelProcess;

    impl BrowserProcessHandler {
        fn on_schedule_message_pump_work(&self, delay_ms: i64) {
            super::pump::schedule(delay_ms);
        }
    }
}

wrap_request_context_handler! {
    pub struct ContextRoute {
        proxy: Option<u16>,
    }

    impl RequestContextHandler {
        fn on_request_context_initialized(&self, request_context: Option<&mut RequestContext>) {
            if let Some(context) = request_context {
                route(context, self.proxy);
            }
        }
    }
}

/// Sends a context's traffic through `proxy`, the local SOCKS5 port that reaches another computer, or directly.
/// `<-loopback>` undoes Chromium's implicit bypass, so `localhost` is the other computer's, as in main.
pub fn route(context: &RequestContext, proxy: Option<u16>) {
    let (Some(rules), Some(mut value)) = (dictionary_value_create(), value_create()) else { return };
    match proxy {
        Some(port) => {
            rules.set_string(Some(&"mode".into()), Some(&"fixed_servers".into()));
            rules.set_string(Some(&"server".into()), Some(&format!("socks5://127.0.0.1:{port}").as_str().into()));
            rules.set_string(Some(&"bypass_list".into()), Some(&"<-loopback>".into()));
        }
        None => {
            rules.set_string(Some(&"mode".into()), Some(&"direct".into()));
        }
    }
    let mut rules = rules;
    value.set_dictionary(Some(&mut rules));
    let mut error = CefString::default();
    context.set_preference(Some(&"proxy".into()), Some(&mut value), Some(&mut error));
}
