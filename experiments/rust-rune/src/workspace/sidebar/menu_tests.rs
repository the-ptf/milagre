use rune::{Key, PathAction};

use super::menu::{Line, MenuAction, MenuContext, lines};
use super::tests::{CHILD, PARENT, PINNED, PLAIN, REMOTE, Run, cmd, plain};
use crate::data::{ChatPatch, HostWrite};

fn actions(lines: &[Line]) -> Vec<String> {
    lines
        .iter()
        .map(|line| match line {
            Line::Item { action, .. } => action.id(),
            Line::Sub { id, lines, .. } => format!("menu/{id}[{}]", actions(lines).join(",")),
            Line::Divider => "-".into(),
        })
        .collect()
}

#[test]
fn the_menu_follows_chat_menus_order() {
    let ctx = MenuContext { path: Some("/w".into()), branch: Some("b".into()), linkable: true, ..MenuContext::default() };
    assert_eq!(
        actions(&lines(&ctx, Some("Zed"))),
        [
            "menu/pin",
            "menu/done",
            "-",
            "menu/rename",
            "menu/reload",
            "menu/link-with",
            "-",
            "menu/copy[menu/copy-path,menu/copy-branch]",
            "menu/open-in[menu/reveal,menu/editor-0]",
        ]
    );
}

#[test]
fn the_menu_reads_the_chats_state() {
    let ctx = MenuContext { pinned: true, done: true, has_parent: true, linked: true, linkable: true, ..MenuContext::default() };
    let ids = actions(&lines(&ctx, None));
    for id in ["menu/unpin", "menu/reopen", "menu/remove-link", "menu/detach", "menu/delete"] {
        assert!(ids.iter().any(|at| at == id), "{id} missing from {ids:?}");
    }
    assert!(!ids.iter().any(|at| at.starts_with("menu/copy")), "no path, no Copy: {ids:?}");
    assert!(!ids.iter().any(|at| at == "menu/link-with"), "no path, no Link with: {ids:?}");
    let remote = MenuContext { path: Some("/w".into()), branch: Some("b".into()), remote: true, ..MenuContext::default() };
    let remote_ids = actions(&lines(&remote, Some("Zed")));
    assert!(!remote_ids.iter().any(|at| at.starts_with("menu/open-in")));
    assert!(remote_ids.iter().any(|at| at.starts_with("menu/copy")), "a remote Chat still copies: {remote_ids:?}");
    assert!(!remote_ids.iter().any(|at| at == "menu/delete"), "only a Done Chat offers Delete");
}

#[test]
fn a_secondary_press_opens_the_menu_at_the_row() {
    let mut run = Run::new();
    run.open_menu(PLAIN);
    assert_eq!(run.read(|s| s.sidebar.menu.as_ref().map(|menu| menu.key.clone())), Some(PLAIN.to_owned()));
    for key in ["menu/pin", "menu/done", "menu/rename", "menu/reload", "menu/copy", "menu/open-in"] {
        assert!(run.shown(key), "{key} is not drawn");
    }
    run.key(plain(Key::Escape));
    assert!(run.read(|s| s.sidebar.menu.is_none()));
    assert!(!run.shown("menu/pin"));
}

#[test]
fn a_remote_chats_menu_has_no_finder_or_editor() {
    let mut run = Run::new();
    run.open_menu(REMOTE);
    assert!(run.shown("menu/done"));
    assert!(!run.shown("menu/open-in"));
    assert!(!run.shown("menu/link-with"));
}

#[test]
fn mark_done_from_the_menu_writes_and_offers_undo() {
    let mut run = Run::new();
    run.open_menu(PLAIN);
    run.press("menu/done");
    assert!(run.read(|s| s.sidebar.menu.is_none()));
    assert!(run.read(|s| s.sidebar.row(PLAIN).is_some_and(|row| row.done())));
    assert!(matches!(run.writes().last(), Some(HostWrite::PatchChat { chat, patch: ChatPatch::DoneAt(Some(_)) }) if chat == PLAIN));
    run.key(cmd('z', false));
    assert!(matches!(run.writes().last(), Some(HostWrite::PatchChat { chat, patch: ChatPatch::DoneAt(None) }) if chat == PLAIN));
}

#[test]
fn pin_and_unpin_from_the_menu() {
    let mut run = Run::new();
    run.open_menu(PLAIN);
    run.press("menu/pin");
    assert!(matches!(run.writes().last(), Some(HostWrite::Pin { chat, order: Some(_) }) if chat == PLAIN));
    assert_eq!(run.keys().iter().position(|key| key == PLAIN), Some(2));
    run.open_menu(PINNED);
    run.press("menu/unpin");
    assert_eq!(run.writes().last(), Some(&HostWrite::Pin { chat: PINNED.into(), order: None }));
}

#[test]
fn reload_sends_its_write() {
    let mut run = Run::new();
    run.open_menu(PLAIN);
    run.press("menu/reload");
    assert_eq!(run.writes().last(), Some(&HostWrite::ReloadChat { chat: PLAIN.into() }));
    assert!(run.shown("sidebar/toast"));
}

#[test]
fn detach_takes_a_subchat_out_of_its_family() {
    let mut run = Run::new();
    run.apart(CHILD);
    run.grouped_around(PARENT);
    run.open_menu(CHILD);
    run.press("menu/detach");
    assert_eq!(run.writes().last(), Some(&HostWrite::PatchChat { chat: CHILD.into(), patch: ChatPatch::Detach }));
    assert!(run.read(|s| s.sidebar.row(CHILD).is_some_and(|row| row.parent.is_none())));
}

#[test]
fn rename_types_into_the_title_and_enter_keeps_it() {
    let mut run = Run::new();
    run.open_menu(PLAIN);
    run.press("menu/rename");
    assert!(run.shown(super::row::RENAME_FIELD));
    run.key(plain(Key::Text("Linux intro hang".into())));
    run.key(plain(Key::Enter));
    assert!(run.read(|s| s.sidebar.renaming.is_none()));
    assert_eq!(run.writes().last(), Some(&HostWrite::PatchChat { chat: PLAIN.into(), patch: ChatPatch::Title("Linux intro hang".into()) }));
    assert_eq!(run.read(|s| s.sidebar.row(PLAIN).map(|row| row.title.clone())).as_deref(), Some("Linux intro hang"));
}

#[test]
fn escape_leaves_the_title_as_it_was() {
    let mut run = Run::new();
    run.open_menu(PLAIN);
    run.press("menu/rename");
    run.key(plain(Key::Text("x".into())));
    run.key(plain(Key::Escape));
    assert!(run.read(|s| s.sidebar.renaming.is_none()));
    assert!(!run.writes().iter().any(|write| matches!(write, HostWrite::PatchChat { patch: ChatPatch::Title(_), .. })));
}

#[test]
fn copy_path_and_branch_reach_the_clipboard() {
    let mut run = Run::new();
    run.act(|s, tx| {
        s.sidebar_copy(PLAIN, false, tx);
    });
    assert_eq!(run.clipboard.content().expect("copied").text(), "/fixture/worktrees/milagre-ade/fix-linux-onboarding-intro-73");
    run.open_menu(PLAIN);
    run.hover("menu/copy");
    run.press("menu/copy-branch");
    assert_eq!(run.clipboard.content().expect("copied").text(), "milagre/fix-linux-onboarding-intro");
    assert!(!run.shown("sidebar/toast"), "a copy shows no toast");
}

#[test]
fn finder_reveals_the_worktree() {
    let mut run = Run::new();
    run.open_menu(PLAIN);
    run.hover("menu/open-in");
    run.press("menu/reveal");
    let requests = run.rt.take_path_requests();
    assert_eq!(requests.len(), 1);
    assert_eq!(requests[0].path, std::path::PathBuf::from("/fixture/worktrees/milagre-ade/fix-linux-onboarding-intro-73"));
    assert_eq!(requests[0].action, PathAction::Reveal);
}

#[test]
fn delete_hides_a_done_chat_and_undo_holds_for_six_seconds() {
    let mut run = Run::new();
    let done = run.read(|s| s.sidebar.lists.done[0].key.clone());
    let listed = |run: &mut Run, key: &str| run.read(|s| s.sidebar.lists.done.iter().any(|row| row.key == key));
    run.press("sidebar/done");
    run.open_menu(&done);
    run.press("menu/delete");
    assert_eq!(run.writes().last(), Some(&HostWrite::ArchiveChat { chat: done.clone() }));
    assert!(!listed(&mut run, &done));
    run.key(cmd('z', false));
    assert_eq!(run.writes().last(), Some(&HostWrite::UnarchiveChat { chat: done.clone() }));
    assert!(listed(&mut run, &done));

    run.open_menu(&done);
    run.press("menu/delete");
    run.wait(6.5);
    run.key(cmd('z', false));
    assert_eq!(run.writes().last(), Some(&HostWrite::ArchiveChat { chat: done.clone() }));
    assert!(!listed(&mut run, &done));
}

#[test]
fn every_action_has_a_key() {
    let ids: Vec<String> = [
        MenuAction::Pin,
        MenuAction::Unpin,
        MenuAction::Done,
        MenuAction::Reopen,
        MenuAction::Rename,
        MenuAction::Reload,
        MenuAction::LinkWith,
        MenuAction::RemoveLink,
        MenuAction::Detach,
        MenuAction::CopyPath,
        MenuAction::CopyBranch,
        MenuAction::Reveal,
        MenuAction::Editor(1),
        MenuAction::Delete,
    ]
    .into_iter()
    .map(MenuAction::id)
    .collect();
    let mut unique = ids.clone();
    unique.dedup();
    assert_eq!(unique.len(), ids.len());
    assert_eq!(ids[12], "menu/editor-1");
}

#[test]
fn a_links_chat_offers_delete_before_it_is_done() {
    let plain = lines(&MenuContext::default(), None);
    assert!(!plain.iter().any(|line| matches!(line, Line::Item { action: MenuAction::Delete, .. })));
    let early = lines(&MenuContext { delete_early: true, ..MenuContext::default() }, None);
    assert!(early.iter().any(|line| matches!(line, Line::Item { action: MenuAction::Delete, .. })));
}
