use super::list::Grouping;
use super::scope::{REMOVE_DIALOG, SCOPE_MENU};
use super::tests::{PLAIN, Run};
use crate::data::HostWrite;

fn grouped() -> (Run, String) {
    let mut run = Run::new();
    run.act(|s, _| s.sidebar_set_grouping(Grouping::Project));
    let home = run
        .read(|s| s.sidebar.lists.entries.iter().find_map(|entry| entry.group().filter(|group| group.home)).map(|group| group.id.clone()));
    run.act(|s, _| s.sidebar_toggle_group(&home.expect("the Chats heading")));
    let id = run
        .read(|s| s.sidebar.lists.entries.iter().find_map(|entry| entry.group().filter(|group| !group.home)).map(|group| group.id.clone()));
    (run, id.expect("a Project heading"))
}

fn heading_of(run: &mut Run, chat: &str) -> String {
    run.read(|s| {
        let scope = chat.rsplit_once('#').map(|(scope, _)| scope.to_owned()).unwrap_or_default();
        s.sidebar
            .lists
            .entries
            .iter()
            .find_map(|entry| entry.group().filter(|group| group.copies.iter().any(|(key, _)| *key == scope)))
            .map(|group| group.id.clone())
            .expect("the Chat's heading")
    })
}

#[test]
fn a_grouped_list_lifts_its_pins_under_a_pinned_label() {
    let (mut run, _) = grouped();
    let keys = run.keys();
    assert_eq!(&keys[..3], [super::list::PINNED_LABEL, super::tests::PINNED, super::tests::SECOND_PIN]);
    assert_eq!(keys[3], super::list::PINNED_GAP);
    assert_eq!(keys.iter().filter(|key| *key == super::tests::PINNED).count(), 1, "a pin shows once");
    assert!(run.shown(super::list::PINNED_LABEL));
}

#[test]
fn new_chat_on_a_heading_starts_one_in_that_project() {
    let (mut run, id) = grouped();
    run.act(|s, _| *s.open = None);
    let scope = run.read(|s| s.sidebar_group(&id).map(|group| group.scope.clone())).expect("heading");
    run.hover(&format!("sidebar/group/{id}"));
    run.press(&format!("sidebar/scope-new/{id}"));
    assert_eq!(run.writes().last(), Some(&HostWrite::NewChatIn { scope: Some(scope) }));
}

#[test]
fn the_open_chats_heading_is_current_and_its_new_chat_stays_there() {
    let (mut run, _) = grouped();
    run.act(|s, _| *s.open = Some(PLAIN.to_owned()));
    let id = heading_of(&mut run, PLAIN);
    assert!(run.read(|s| s.sidebar_group(&id).is_some_and(|group| s.sidebar_group_current(group))));
    run.act(|s, _| s.sidebar_scope_new_chat(&id));
    assert_eq!(run.writes().last(), Some(&HostWrite::NewChat));
}

#[test]
fn more_copies_the_projects_name_and_closes() {
    let (mut run, id) = grouped();
    let name = run.read(|s| s.sidebar_group(&id).map(|group| group.label.clone())).expect("heading");
    run.hover(&format!("sidebar/group/{id}"));
    run.press(&format!("sidebar/scope-more/{id}"));
    assert!(run.shown(&format!("{SCOPE_MENU}-menu")));
    run.press("scope-menu/copy-name");
    assert_eq!(run.clipboard.content().expect("copied").text(), name);
    assert!(run.read(|s| s.sidebar.scope_menu.is_none()));
}

#[test]
fn remove_project_asks_first_and_cancel_keeps_it() {
    let (mut run, id) = grouped();
    let scope = run.read(|s| s.sidebar_group(&id).map(|group| group.scope.clone())).expect("heading");
    run.act(|s, _| s.sidebar_toggle_scope_menu(&id));
    run.press("scope-menu/remove");
    assert!(run.shown(&format!("{REMOVE_DIALOG}-dialog")));
    run.press("sidebar/remove-cancel");
    assert!(!run.shown(&format!("{REMOVE_DIALOG}-dialog")));
    assert!(!run.writes().iter().any(|write| matches!(write, HostWrite::RemoveProject { .. })));

    run.act(|s, _| s.sidebar_toggle_scope_menu(&id));
    run.press("scope-menu/remove");
    run.press("sidebar/remove-confirm");
    assert_eq!(run.writes().last(), Some(&HostWrite::RemoveProject { scope }));
    assert!(!run.shown(&format!("{REMOVE_DIALOG}-dialog")));
}

#[test]
fn the_chats_heading_has_no_menu() {
    let (mut run, _) = grouped();
    let home = run
        .read(|s| s.sidebar.lists.entries.iter().find_map(|entry| entry.group().filter(|group| group.home)).map(|group| group.id.clone()));
    let home = home.expect("the Chats heading");
    assert!(!run.shown(&format!("sidebar/scope-more/{home}")));
    run.act(|s, _| s.sidebar_scope_new_chat(&home));
    assert_eq!(run.writes().last(), Some(&HostWrite::NewChatIn { scope: None }));
}
