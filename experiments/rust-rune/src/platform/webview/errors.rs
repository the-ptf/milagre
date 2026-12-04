//! What a tab says when its page didn't load, from Chromium's network error, in main's words (`loadError` in
//! `browser-webviews.ts`).

use crate::workspace::panel::browser::address::host_label;

/// `net::ERR_ABORTED`: a load replaced by another, which main doesn't report.
pub const ABORTED: i32 = -3;
const CONNECTION_REFUSED: i32 = -102;
const NAME_NOT_RESOLVED: i32 = -105;
const SOCKS_CONNECTION_FAILED: i32 = -120;

/// Main's sentence for a load that failed with `code`, `description` being Chromium's name for it.
pub fn load_error(code: i32, description: &str, url: &str, remote: bool) -> String {
    let host = host_label(url);
    if code == CONNECTION_REFUSED {
        return format!("Nothing is answering at {host}. Is the server running?");
    }
    if remote && code == SOCKS_CONNECTION_FAILED {
        return format!("Its computer couldn't reach {host}. Is the server running there?");
    }
    if code == NAME_NOT_RESOLVED {
        return format!("{host} could not be found.");
    }
    let description = description.strip_prefix("net::").unwrap_or(description);
    if description.is_empty() { format!("The page didn't load ({code}).") } else { format!("The page didn't load ({description}).") }
}
