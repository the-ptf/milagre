//! The address bar's rules, as `packages/shared/src/browser.ts` has them: what the bar shows for a page and the
//! page a typed address opens.

/// The blank page a new tab shows.
pub const BLANK: &str = "about:blank";

/// What the address bar shows for `url`: nothing for the blank page (`addressText`).
pub fn address_text(url: &str) -> &str {
    if url == BLANK { "" } else { url }
}

/// The page typed text opens (`addressToUrl`): the blank page for nothing, an http(s) address as typed, a host
/// with `http://` when it is on this network and `https://` otherwise, and anything else as a Google search.
pub fn address_to_url(text: &str) -> String {
    let typed = text.trim();
    if typed.is_empty() {
        return BLANK.to_owned();
    }
    let lower = typed.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") || lower == BLANK {
        return typed.to_owned();
    }
    if let Some((host, port)) = host_and_port(typed)
        && (host.eq_ignore_ascii_case("localhost") || dotted(host, port))
    {
        let scheme = if local(host) { "http" } else { "https" };
        return format!("{scheme}://{typed}");
    }
    format!("https://www.google.com/search?q={}", encode_component(typed))
}

fn word(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

/// `^[\w.-]+(:\d+)?([/?#].*)?$` with no space: the host and whether a port followed it.
fn host_and_port(typed: &str) -> Option<(&str, bool)> {
    if typed.chars().any(char::is_whitespace) {
        return None;
    }
    let end = typed.find(['/', '?', '#']).unwrap_or(typed.len());
    let head = &typed[..end];
    let (host, port) = match head.split_once(':') {
        Some((host, port)) => {
            if port.is_empty() || !port.chars().all(|c| c.is_ascii_digit()) {
                return None;
            }
            (host, true)
        }
        None => (head, false),
    };
    (!host.is_empty() && host.chars().all(|c| word(c) || c == '.' || c == '-')).then_some((host, port))
}

/// `^[\w-]+(\.[\w-]+)+`: at least two labels, none empty.
fn dotted(host: &str, _port: bool) -> bool {
    let labels: Vec<&str> = host.split('.').collect();
    labels.len() >= 2 && labels.iter().all(|label| !label.is_empty() && label.chars().all(|c| word(c) || c == '-'))
}

fn octets(host: &str) -> Option<Vec<u32>> {
    let parts: Vec<&str> = host.split('.').collect();
    if parts.len() != 4 || parts.iter().any(|p| p.is_empty() || !p.chars().all(|c| c.is_ascii_digit())) {
        return None;
    }
    parts.iter().map(|p| p.parse().ok()).collect()
}

/// localhost, loopback, the private ranges and `.local` names: the pages `http://` reaches.
fn local(host: &str) -> bool {
    let lower = host.to_ascii_lowercase();
    if lower == "localhost" || lower.ends_with(".local") && lower.len() > ".local".len() {
        return true;
    }
    match octets(host).as_deref() {
        Some([127, ..] | [10, ..] | [0, 0, 0, 0] | [192, 168, ..]) => true,
        Some([172, b, ..]) => (16..=31).contains(b),
        _ => false,
    }
}

/// `encodeURIComponent`.
pub fn encode_component(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for byte in text.bytes() {
        let c = byte as char;
        if c.is_ascii_alphanumeric() || "-_.!~*'()".contains(c) {
            out.push(c);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

/// Whether the panel may load `url`: http(s) and the blank page (`isPageUrl`).
pub fn is_page_url(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    url == BLANK || lower.starts_with("http://") || lower.starts_with("https://")
}

/// The page with its fragment and trailing slash dropped, to match a tab with a listed target (`samePage`).
pub fn same_page(url: &str) -> &str {
    let url = url.split('#').next().unwrap_or(url);
    url.strip_suffix('/').unwrap_or(url)
}

/// The host a tab names when it has no title (`hostLabel`).
pub fn host_label(url: &str) -> &str {
    let Some((_, rest)) = url.split_once("://") else { return url };
    let host = rest.split(['/', '?', '#']).next().unwrap_or(rest);
    if host.is_empty() { url } else { host }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn typed_addresses_open_the_page_main_opens() {
        let cases = [
            ("", "about:blank"),
            ("   ", "about:blank"),
            ("about:blank", "about:blank"),
            ("https://example.com/a", "https://example.com/a"),
            ("HTTP://Example.com", "HTTP://Example.com"),
            ("localhost:3000", "http://localhost:3000"),
            ("localhost", "http://localhost"),
            ("localhost/x?y", "http://localhost/x?y"),
            ("127.0.0.1:8080", "http://127.0.0.1:8080"),
            ("192.168.1.4:5173/app", "http://192.168.1.4:5173/app"),
            ("172.20.0.1", "http://172.20.0.1"),
            ("172.40.0.1", "https://172.40.0.1"),
            ("box.local:3000", "http://box.local:3000"),
            ("milagre.cloud", "https://milagre.cloud"),
            ("docs.rs/wry", "https://docs.rs/wry"),
            ("rust webview", "https://www.google.com/search?q=rust%20webview"),
            ("wry", "https://www.google.com/search?q=wry"),
            ("a:b", "https://www.google.com/search?q=a%3Ab"),
        ];
        for (typed, url) in cases {
            assert_eq!(address_to_url(typed), url, "{typed:?}");
        }
    }

    #[test]
    fn the_bar_and_tabs_name_pages_as_main_does() {
        assert_eq!(address_text("about:blank"), "");
        assert_eq!(address_text("http://localhost:3000/"), "http://localhost:3000/");
        assert_eq!(host_label("http://localhost:3000/a?b"), "localhost:3000");
        assert_eq!(host_label("not a url"), "not a url");
        assert_eq!(same_page("http://a.com/x/#top"), "http://a.com/x");
        assert!(is_page_url("https://a.com") && is_page_url("about:blank"));
        assert!(!is_page_url("file:///etc/hosts") && !is_page_url("milagre://x") && !is_page_url("javascript:alert(1)"));
    }
}
