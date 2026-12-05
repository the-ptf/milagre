use rune::Key;

use super::filters::FILTERS_MENU;
use super::new_menu::NEW_MENU;
use super::tests::{Run, plain};
use crate::platform::commands::Command;

/// The footer's buttons in order.
const FOOTER: [&str; 5] = ["sidebar/new", "sidebar/filters", "sidebar/usage", "sidebar/pull-requests", "sidebar/settings"];

fn rect(run: &Run, key: &str) -> [f32; 4] {
    run.rt.presented(key).unwrap_or_else(|| panic!("{key} is not drawn")).0
}

fn texts(run: &Run, inside: [f32; 4]) -> Vec<String> {
    run.rt
        .elements()
        .into_iter()
        .filter(|e| e.rect[1] >= inside[1] && e.rect[1] + e.rect[3] <= inside[1] + inside[3])
        .filter_map(|e| e.text)
        .collect()
}

#[test]
fn the_sidebar_has_no_search_and_its_footer_leads_with_the_plus_and_filters() {
    let run = Run::new();
    assert!(!run.shown("sidebar/search"));
    assert!(!run.shown_text("Search Chats"), "the sidebar has no search field");
    let rects: Vec<[f32; 4]> = FOOTER.iter().map(|key| rect(&run, key)).collect();
    for (pair, keys) in rects.windows(2).zip(FOOTER.windows(2)) {
        assert_eq!(pair[0][1], pair[1][1], "{} and {} share the footer's line", keys[0], keys[1]);
        assert!(pair[0][0] < pair[1][0], "{} comes before {}", keys[0], keys[1]);
    }
    assert_eq!(rects[1][0] - (rects[0][0] + rects[0][2]), crate::workspace::sidebar_card::FOOTER_GAP_X);
    assert!(rect(&run, "sidebar/rows")[1] < rect(&run, "sidebar/footer")[1]);
}

#[test]
fn the_plus_opens_new_chat_and_add_project_upward() {
    let mut run = Run::new();
    run.press("sidebar/new");
    let menu = rect(&run, &format!("{NEW_MENU}-menu"));
    let plus = rect(&run, "sidebar/new");
    assert!(menu[1] + menu[3] <= plus[1], "the menu opens over the +: {menu:?} over {plus:?}");
    assert_eq!(menu[0], plus[0], "it starts at the +'s left edge");
    let chat = rect(&run, &format!("{NEW_MENU}/chat"));
    let project = rect(&run, &format!("{NEW_MENU}/project"));
    assert!(chat[1] < project[1], "New Chat comes first");
    let copy = texts(&run, menu);
    let keys = run.read(|s| [Command::NewChat, Command::AddProject].map(|command| crate::workspace::shortcut(s, command)));
    let [Some(new_chat), Some(add_project)] = keys else { panic!("both rows have a shortcut: {keys:?}") };
    for word in ["New Chat", "Add Project…", new_chat.as_str(), add_project.as_str()] {
        assert!(copy.iter().any(|text| text == word), "{word} is not in {copy:?}");
    }
    run.key(plain(Key::Escape));
    assert!(!run.shown(&format!("{NEW_MENU}-menu")), "Escape closes it");
    assert!(!run.read(|s| s.sidebar.new_menu));
}

#[test]
fn the_plus_menu_rows_start_a_chat_and_add_a_project() {
    let mut run = Run::new();
    run.press("sidebar/new");
    run.press(&format!("{NEW_MENU}/chat"));
    assert!(run.read(|s| s.composer.new_chat.is_some()), "New Chat opens the new Chat tray");
    assert!(!run.shown(&format!("{NEW_MENU}-menu")), "picking a row closes the menu");
    run.press("sidebar/new");
    run.press(&format!("{NEW_MENU}/project"));
    assert!(run.read(|s| s.dialogs.add_project.is_some()), "Add Project… opens its dialog");
}

#[test]
fn filters_opens_upward_from_the_footer() {
    let mut run = Run::new();
    run.press("sidebar/filters");
    let menu = rect(&run, &format!("{FILTERS_MENU}-menu"));
    let button = rect(&run, "sidebar/filters");
    assert!(menu[1] + menu[3] <= button[1], "Filters opens over its button: {menu:?} over {button:?}");
    assert_eq!(menu[0], button[0], "it starts at the button's left edge");
}

#[test]
fn the_rail_runs_the_footer_bottom_up_and_its_menus_open() {
    let mut run = Run::new();
    run.act(|s, _| s.toggle_sidebar());
    let rects: Vec<[f32; 4]> = FOOTER.iter().map(|key| rect(&run, key)).collect();
    for (pair, keys) in rects.windows(2).zip(FOOTER.windows(2)) {
        assert!(pair[0][1] > pair[1][1], "{} sits under {}", keys[0], keys[1]);
    }
    run.press("sidebar/filters");
    let menu = rect(&run, &format!("{FILTERS_MENU}-menu"));
    let button = rect(&run, "sidebar/filters");
    assert!(menu[0] >= button[0] + button[2], "Filters opens beside the rail: {menu:?} right of {button:?}");
    assert_eq!(menu[1] + menu[3], button[1] + button[3], "bottoms aligned");
    run.key(plain(Key::Escape));
    assert!(!run.shown(&format!("{FILTERS_MENU}-menu")));
    run.press("sidebar/new");
    let menu = rect(&run, &format!("{NEW_MENU}-menu"));
    assert!(menu[1] + menu[3] <= rect(&run, "sidebar/new")[1], "the + menu opens over the rail's +");
}

#[test]
fn plan_usage_shows_as_the_button_or_the_meters_never_both() {
    let mut run = Run::new();
    assert!(run.shown("sidebar/usage"), "Show in sidebar starts on Button");
    assert!(!run.shown(super::USAGE_LIST));
    for (pick, button, meters) in [("meters", false, true), ("compact", false, true), ("off", false, false), ("button", true, false)] {
        run.act(|s, _| s.settings.store.set_sidebar_usage(pick));
        assert_eq!((run.shown("sidebar/usage"), run.shown(super::USAGE_LIST)), (button, meters), "{pick}");
    }
}

#[test]
fn the_usage_list_and_the_plan_usage_button_have_their_own_keys() {
    let mut run = Run::new();
    for pick in ["button", "meters"] {
        run.act(|s, _| s.settings.store.set_sidebar_usage(pick));
        let keyed = |key: &str| run.rt.elements().into_iter().filter(|e| !e.exiting && e.key.as_deref() == Some(key)).count();
        assert_eq!((keyed("sidebar/usage"), keyed(super::USAGE_LIST)), if pick == "button" { (1, 0) } else { (0, 1) }, "{pick}");
    }
}
