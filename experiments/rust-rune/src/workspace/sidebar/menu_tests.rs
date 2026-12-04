use rune::{Key, PathAction};

use super::menu::{Line, MenuAction, MenuContext, lines};
use super::tests::{CHILD, PINNED, PLAIN, REMOTE, Run, cmd, plain};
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
        actions(&lines(&ctx, &["Zed"])),
        [
            "menu/pin",
            "menu/done",
            "-",
            "menu/rename",
            "menu/reload",
            "menu/fork",
            "menu/unread",
            "menu/link-with",
            "-",
            "menu/copy[menu/copy-path,menu/copy-branch]",
            "menu/open-in[menu/reveal,menu/editor-0]",
            "-",
            "menu/delete",
        ]
    );
}

#[test]
fn the_menu_reads_the_chats_state() {
    let ctx =
        MenuContext { pinned: true, done: true, unread: true, has_parent: true, linked: true, linkable: true, ..MenuContext::default() };
    let ids = actions(&lines(&ctx, &[]));
    for id in ["menu/unpin", "menu/reopen", "menu/read", "menu/remove-link", "menu/detach"] {
        assert!(ids.iter().any(|at| at == id), "{id} missing from {ids:?}");
    }
    assert!(!ids.iter().any(|at| at.starts_with("menu/copy")), "no path, no Copy: {ids:?}");
    let remote = MenuContext { path: Some("/w".into()), remote: true, ..MenuContext::default() };
    assert!(!actions(&lines(&remote, &["Zed"])).iter().any(|at| at.starts_with("menu/open-in")));
}

#[test]
fn a_secondary_press_opens_the_menu_at_the_row() {
    let mut run = Run::new();
    run.open_menu(PLAIN);
    assert_eq!(run.read(|s| s.sidebar.menu.as_ref().map(|menu| menu.key.clone())), Some(PLAIN.to_owned()));
    for key in ["menu/pin", "menu/done", "menu/rename", "menu/fork", "menu/copy", "menu/open-in", "menu/delete"] {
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
fn read_state_fork_and_reload_send_their_writes() {
    let mut run = Run::new();
    run.open_menu(PLAIN);
    run.press("menu/unread");
    assert_eq!(run.writes().last(), Some(&HostWrite::PatchChat { chat: PLAIN.into(), patch: ChatPatch::Unread(true) }));
    run.open_menu(PLAIN);
    run.press("menu/read");
    assert_eq!(run.writes().last(), Some(&HostWrite::PatchChat { chat: PLAIN.into(), patch: ChatPatch::Unread(false) }));
    run.open_menu(PLAIN);
    run.press("menu/fork");
    assert_eq!(run.writes().last(), Some(&HostWrite::ForkChat { chat: PLAIN.into() }));
    run.open_menu(PLAIN);
    run.press("menu/reload");
    assert_eq!(run.writes().last(), Some(&HostWrite::ReloadChat { chat: PLAIN.into() }));
}

#[test]
fn detach_takes_a_subchat_out_of_its_family() {
    let mut run = Run::new();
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
    run.key(plain(Key::Text(" now".into())));
    run.key(plain(Key::Enter));
    assert!(run.read(|s| s.sidebar.renaming.is_none()));
    assert_eq!(
        run.writes().last(),
        Some(&HostWrite::PatchChat { chat: PLAIN.into(), patch: ChatPatch::Title("Fix Linux onboarding intro hang now".into()) })
    );
    assert_eq!(run.read(|s| s.sidebar.row(PLAIN).map(|row| row.title.clone())).as_deref(), Some("Fix Linux onboarding intro hang now"));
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
    assert!(run.shown("sidebar/toast"));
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
fn delete_hides_the_chat_and_undo_holds_for_six_seconds() {
    let mut run = Run::new();
    run.open_menu(PLAIN);
    run.press("menu/delete");
    assert_eq!(run.writes().last(), Some(&HostWrite::ArchiveChat { chat: PLAIN.into() }));
    assert!(!run.keys().contains(&PLAIN.to_owned()));
    run.key(cmd('z', false));
    assert_eq!(run.writes().last(), Some(&HostWrite::UnarchiveChat { chat: PLAIN.into() }));
    assert!(run.keys().contains(&PLAIN.to_owned()));

    run.open_menu(PLAIN);
    run.press("menu/delete");
    run.wait(6.5);
    run.key(cmd('z', false));
    assert_eq!(run.writes().last(), Some(&HostWrite::ArchiveChat { chat: PLAIN.into() }));
    assert!(!run.keys().contains(&PLAIN.to_owned()));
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
        MenuAction::Fork,
        MenuAction::MarkRead,
        MenuAction::MarkUnread,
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
    assert_eq!(ids[15], "menu/editor-1");
}
