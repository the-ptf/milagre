//! The commands Electron's main process sends the daemon for its window, outside the preload: the Browser panel's
//! pages and their DevTools endpoint (`browser:panel-pages`, `computers:browser-pages`) and a paired computer's
//! browser proxy (`computers:browser-proxy`), all in `apps/desktop/electron/main.cjs`. A native frontend owns its
//! Browser panel too, so it sends them itself. `host_commands_are_sent_by_main` fails when main stops sending one.
pub(crate) const HOST_COMMANDS: &[&str] = &[
    "browser:panel-pages",
    "computers:browser-pages",
    "computers:browser-proxy",
];

pub(crate) fn allowed(method: &str) -> Option<&'static str> {
    HOST_COMMANDS
        .binary_search(&method)
        .ok()
        .map(|index| HOST_COMMANDS[index])
}
