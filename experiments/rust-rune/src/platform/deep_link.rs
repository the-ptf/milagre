//! `milagre://chat` links, after `packages/shared/src/chat-link.mjs` and `apps/desktop/electron/chat-links.cjs`.
//!
//! A link opened from outside the app arrives through `App::on_open_url` (the bundle declares the scheme in
//! `CFBundleURLTypes`). The window takes it at once: [`crate::app::State::open_link`] finds the Chat among the
//! sidebar's rows, or keeps the reason it couldn't for the notice to show.
//!
//! The bundle declares [`BUNDLE_SCHEME`], not `milagre`: two apps claiming one scheme leave macOS to pick either, and
//! links meant for Milagre.app would open here. The parser takes both, so a link copied from Milagre opens when it
//! is pasted into `open milagre-rune://...` by hand.

/// The scheme `scripts/bundle-macos.sh` declares by default.
pub const BUNDLE_SCHEME: &str = "milagre-rune";

/// The schemes [`parse_chat_link`] reads, as `chat-link.mjs`'s `LINK` does plus this bundle's.
pub const SCHEMES: &[&str] = &["milagre", "milagre-local", BUNDLE_SCHEME];

/// A parsed link: the Project's path on its computer, the Chat's number, and the computer by name when the link
/// names one.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ChatLink {
    pub project_path: String,
    pub session_id: u64,
    pub computer: Option<String>,
}

/// `chatLink`: the link for a Chat.
pub fn chat_link(link: &ChatLink) -> String {
    let mut out = format!("milagre://chat?project={}&id={}", encode(&link.project_path), link.session_id);
    if let Some(computer) = link.computer.as_deref().filter(|c| !c.is_empty()) {
        out.push_str("&computer=");
        out.push_str(&encode(computer));
    }
    out
}

/// `parseChatLink`: `Ok(None)` for anything that isn't a Chat link, an error with the desktop's words for a Chat link
/// that is broken.
pub fn parse_chat_link(input: &str) -> Result<Option<ChatLink>, String> {
    let Some(query) = link_query(input.trim()) else { return Ok(None) };
    let params = read_query(query);
    let Some(project) = params.iter().find(|(k, _)| k == "project").map(|(_, v)| v.trim().to_string()) else { return Ok(None) };
    if !absolute(&project) {
        return Err("This Chat link has no Project path.".into());
    }
    let id = params.iter().find(|(k, _)| k == "id").map(|(_, v)| v.trim()).unwrap_or("");
    let session_id = if (1..=15).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_digit()) { id.parse().unwrap_or(0) } else { 0 };
    if session_id < 1 {
        return Err("This Chat link has no Chat number.".into());
    }
    let computer = params.iter().find(|(k, _)| k == "computer").map(|(_, v)| v.trim().to_string()).filter(|c| !c.is_empty());
    Ok(Some(ChatLink { project_path: project, session_id, computer }))
}

fn link_query(input: &str) -> Option<&str> {
    let lower = input.to_ascii_lowercase();
    let mut rest = None;
    for scheme in SCHEMES {
        let prefix = format!("{scheme}://");
        if lower.starts_with(&prefix) {
            let after = &input[prefix.len()..];
            rest = Some(after.strip_prefix('/').unwrap_or(after));
            break;
        }
    }
    let rest = match rest {
        Some(rest) => rest,
        None => input.strip_prefix('/').unwrap_or(input),
    };
    if !rest.get(..4).is_some_and(|head| head.eq_ignore_ascii_case("chat")) {
        return None;
    }
    let rest = &rest[4..];
    rest.strip_prefix("/?").or_else(|| rest.strip_prefix('?'))
}

fn read_query(query: &str) -> Vec<(String, String)> {
    let query = query.split('#').next().unwrap_or("");
    query
        .split('&')
        .map(|part| {
            let (key, value) = part.split_once('=').unwrap_or((part, ""));
            let key = decode(key).unwrap_or_else(|| key.to_string());
            (key, decode(&value.replace('+', " ")).unwrap_or_default())
        })
        .collect()
}

fn absolute(path: &str) -> bool {
    let bytes = path.as_bytes();
    path.starts_with('/') || (bytes.len() > 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && matches!(bytes[2], b'\\' | b'/'))
}

/// `decodeURIComponent`; `None` for a malformed escape or bytes that aren't UTF-8.
fn decode(value: &str) -> Option<String> {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = value.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// `encodeURIComponent`.
fn encode(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

/// The sidebar row a link names: its scope's Project path ends the row key's scope (`<computer>|<path>#<id>` or
/// `<path>#<id>`), and the Chat number is the id. Rows on another computer match only when the link names it.
pub fn row_key_for<'a>(link: &ChatLink, rows: impl IntoIterator<Item = (&'a str, &'a str)>) -> Option<String> {
    let id = link.session_id.to_string();
    rows.into_iter()
        .find(|(key, computer)| {
            let Some((scope, chat)) = key.rsplit_once('#') else { return false };
            let path = scope.rsplit_once('|').map_or(scope, |(_, path)| path);
            let computer_ok = link.computer.as_deref().is_none_or(|name| name.trim().eq_ignore_ascii_case(computer.trim()));
            chat == id && path == link.project_path && computer_ok
        })
        .map(|(key, _)| key.to_string())
}
