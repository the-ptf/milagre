//! design-html.cjs and artifact-document.mjs `checkDesignCode`: an interactive design's HTML and its edits.
use super::*;
use std::sync::OnceLock;

pub const MAX_HTML: usize = 1_000_000;
const HOSTS: [&str; 4] = [
    "https://unpkg.com",
    "https://cdn.jsdelivr.net",
    "https://cdnjs.cloudflare.com",
    "https://esm.sh",
];
const WS: &str = r"\t\n\x0B\x0C\r \u{A0}\u{1680}\u{2000}-\u{200A}\u{2028}\u{2029}\u{202F}\u{205F}\u{3000}\u{FEFF}";

fn script_source() -> &'static regex::Regex {
    static PATTERN: OnceLock<regex::Regex> = OnceLock::new();
    PATTERN.get_or_init(|| {
        regex::Regex::new(&format!(
            r#"<(?i-u:script)(?-u:\b)[^>]*?[{WS}](?i-u:src)[{WS}]*=[{WS}]*(?:"([^"]*)"|'([^']*)'|([^{WS}>]+))"#
        ))
        .unwrap()
    })
}
fn cdn_address() -> &'static regex::Regex {
    static PATTERN: OnceLock<regex::Regex> = OnceLock::new();
    PATTERN.get_or_init(|| {
        regex::Regex::new(&format!(
            r#"(?i-u:(?:https?:)?//(?:unpkg\.com|cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|esm\.sh))(/[^{WS}"'`<>()\\]*)?"#
        ))
        .unwrap()
    })
}
fn pinned() -> &'static regex::Regex {
    static PATTERN: OnceLock<regex::Regex> = OnceLock::new();
    PATTERN.get_or_init(|| {
        regex::Regex::new(r"@[0-9]+\.[0-9]+\.[0-9]+|/ajax/libs/[^/]+/[0-9]+\.[0-9]+\.[0-9]+")
            .unwrap()
    })
}

/// The problems with an interactive design's scripts, empty when there are none. An address the design assembles at run
/// time can still pass.
pub fn code_problems(html: &str) -> Vec<String> {
    let mut problems = Vec::new();
    let hosts = HOSTS.join(", ");
    for found in script_source().captures_iter(html) {
        let source = trim(
            found
                .get(1)
                .or_else(|| found.get(2))
                .or_else(|| found.get(3))
                .map_or("", |source| source.as_str()),
        );
        match url::Url::parse(source) {
            Err(_) => problems.push(format!(
                "{} isn't a full address. Load libraries from {hosts}, and write the design's own code inline.",
                if source.is_empty() { "A script" } else { source }
            )),
            Ok(address) => {
                if !HOSTS.contains(&address.origin().ascii_serialization().as_str()) {
                    problems.push(format!("{source} isn't on an allowed CDN ({hosts})."));
                }
            }
        }
    }
    let mut unpinned: Vec<&str> = Vec::new();
    for found in cdn_address().captures_iter(html) {
        let path = found.get(1).map_or("/", |path| path.as_str());
        let address = found.get(0).unwrap().as_str();
        if !pinned().is_match(path) && !unpinned.contains(&address) {
            unpinned.push(address);
        }
    }
    for address in unpinned {
        problems.push(format!(
            "{address} has no exact version. Pin it, such as react@18.3.1."
        ));
    }
    problems
}

pub fn check_html(html: &Value) -> Result<String> {
    let html = html
        .as_str()
        .filter(|html| !trim(html).is_empty())
        .ok_or_else(|| Error::new("An interactive design needs its HTML."))?;
    if html.encode_utf16().count() > MAX_HTML {
        return Err(Error::new(format!(
            "An interactive design's HTML is limited to {MAX_HTML} characters."
        )));
    }
    let problems = code_problems(html);
    if !problems.is_empty() {
        return Err(Error::new(problems.join(" ")));
    }
    Ok(html.to_owned())
}

pub fn edit_html(html: &str, edits: &Value) -> Result<String> {
    let edits = edits
        .as_array()
        .filter(|edits| !edits.is_empty())
        .ok_or_else(|| Error::new("Send at least one edit."))?;
    let mut next = html.to_owned();
    for (index, edit) in edits.iter().enumerate() {
        let number = index + 1;
        let find = edit["find"]
            .as_str()
            .filter(|find| !find.is_empty())
            .ok_or_else(|| Error::new(format!("Edit {number} needs the text to find.")))?;
        let replace = edit["replace"].as_str().ok_or_else(|| {
            Error::new(format!("Edit {number} needs the text to replace it with."))
        })?;
        let count = next.matches(find).count();
        if count == 0 {
            return Err(Error::new(format!("Edit {number}: its text isn't in the design (after the edits before it). Read the design again with design_read.")));
        }
        let all = yes(edit, "all");
        if count > 1 && !all {
            return Err(Error::new(format!("Edit {number}: its text occurs {count} times. Include more of the text around it, or set all to replace every one.")));
        }
        next = if all {
            next.replace(find, replace)
        } else {
            next.replacen(find, replace, 1)
        };
    }
    Ok(next)
}
