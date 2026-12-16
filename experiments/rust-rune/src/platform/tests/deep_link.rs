use crate::platform::deep_link::{ChatLink, chat_link, parse_chat_link, row_key_for};

fn link(path: &str, id: u64, computer: Option<&str>) -> ChatLink {
    ChatLink { project_path: path.into(), session_id: id, computer: computer.map(str::to_string) }
}

#[test]
fn a_link_round_trips() {
    let original = link("/Users/me/Code/my app", 42, Some("Studio Mac"));
    let text = chat_link(&original);
    assert_eq!(text, "milagre://chat?project=%2FUsers%2Fme%2FCode%2Fmy%20app&id=42&computer=Studio%20Mac");
    assert_eq!(parse_chat_link(&text), Ok(Some(original)));
    assert_eq!(chat_link(&link("/a", 1, Some(""))), "milagre://chat?project=%2Fa&id=1");
}

#[test]
fn every_scheme_and_form_parses() {
    let want = Ok(Some(link("/a", 7, None)));
    for input in [
        "milagre://chat?project=%2Fa&id=7",
        "milagre:///chat?project=/a&id=7",
        "MILAGRE://chat/?project=%2Fa&id=7",
        "milagre-local://chat?project=%2Fa&id=7",
        "milagre-rune://chat?project=%2Fa&id=7#frag",
        "chat?project=%2Fa&id=7",
        "  milagre://chat?id=7&project=%2Fa  ",
    ] {
        assert_eq!(parse_chat_link(input), want, "{input}");
    }
}

#[test]
fn other_links_are_not_chat_links() {
    for input in ["https://milagre.cloud", "milagre://settings", "milagre://chat?id=1", "milagre://chatroom?project=%2Fa&id=1"] {
        assert_eq!(parse_chat_link(input), Ok(None), "{input}");
    }
}

#[test]
fn broken_chat_links_say_why() {
    let no_path = Err("This Chat link has no Project path.".to_string());
    let no_number = Err("This Chat link has no Chat number.".to_string());
    assert_eq!(parse_chat_link("milagre://chat?project=relative&id=1"), no_path);
    assert_eq!(parse_chat_link("milagre://chat?project=%2Fa&id=0"), no_number);
    assert_eq!(parse_chat_link("milagre://chat?project=%2Fa&id=abc"), no_number);
    assert_eq!(parse_chat_link("milagre://chat?project=%2Fa"), no_number);
    assert_eq!(parse_chat_link("milagre://chat?project=%2Fa&id=1234567890123456"), no_number);
    assert_eq!(parse_chat_link("milagre://chat?project=C%3A%5Cwork&id=3"), Ok(Some(link("C:\\work", 3, None))));
}

#[test]
fn the_row_is_found_by_path_id_and_computer() {
    let rows = [("/a#7", "This Mac"), ("studio|/a#7", "Studio"), ("/a#8", "This Mac"), ("/b#7", "This Mac")];
    assert_eq!(row_key_for(&link("/a", 8, None), rows), Some("/a#8".into()));
    assert_eq!(row_key_for(&link("/a", 7, None), rows), Some("/a#7".into()));
    assert_eq!(row_key_for(&link("/a", 7, Some("studio")), rows), Some("studio|/a#7".into()));
    assert_eq!(row_key_for(&link("/a", 9, None), rows), None);
    assert_eq!(row_key_for(&link("/c", 7, None), rows), None);
}
