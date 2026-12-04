use crate::workspace::panel::changes::scenes;
use crate::workspace::panel::changes::tests::{click, key_with, runtime, step, tree};

#[test]
fn a_file_opens_the_diff_over_the_chat_and_back_closes_it() {
    let mut rt = runtime(scenes::diff);
    assert!(rt.presented("diff-card").is_some());
    assert!(rt.presented("card").is_none(), "the diff takes the Chat's place");
    let path = rt.state.review.diff.target.clone().expect("a file is open");
    assert!(key_with(&rt, &format!("diff/file:{path}")).is_some());
    assert!(tree(&rt).contains(&format!("Back to {}", rt.state.model.chat.title)));
    click(&mut rt, "diff/back");
    assert!(!rt.state.review.diff.open);
    step(&mut rt, 2.0);
    assert!(rt.presented("diff-card").is_none());
    assert!(rt.presented("card").is_some());
}

#[test]
fn the_diff_fills_the_chat_area_beside_the_changes_card() {
    let rt = runtime(scenes::diff);
    let rect = |key: &str| rt.elements().into_iter().find(|e| e.key.as_deref() == Some(key) && !e.exiting).map(|e| e.rect);
    let diff = rect("diff/scroll").expect("the diff scrolls");
    let chat = rect("main/chat").expect("the Chat area");
    let changes = rect("dock/changes").expect("the Changes card");
    assert!(diff[2] > chat[2] * 0.9, "{diff:?} in {chat:?}");
    assert!(diff[3] > chat[3] * 0.5, "{diff:?} in {chat:?}");
    assert!(diff[0] + diff[2] <= changes[0], "{diff:?} beside {changes:?}");
}

#[test]
fn the_layout_and_wrap_tools_keep_their_choice() {
    let mut rt = runtime(scenes::diff);
    assert!(!rt.state.review.prefs.split());
    click(&mut rt, "diff/layout:split");
    assert!(rt.state.review.prefs.split());
    assert!(tree(&rt).contains("Split view always wraps"));
    click(&mut rt, "diff/layout:unified");
    assert!(!rt.state.review.prefs.split());
    let wrap = rt.state.review.prefs.wrap();
    click(&mut rt, "diff/wrap");
    assert_eq!(rt.state.review.prefs.wrap(), !wrap);
}

#[test]
fn a_comment_shows_in_the_diff_and_sends_to_the_chat() {
    let mut rt = runtime(scenes::diff);
    assert_eq!(rt.state.review.diff.comments.len(), 1);
    let body = rt.state.review.diff.comments[0].body.clone();
    assert!(tree(&rt).contains(&body));
    assert!(tree(&rt).contains("Send 1 comment"));
    click(&mut rt, "diff/send");
    let sent = rt.state.review.diff.outbox.clone().expect("the comments go to the Chat");
    assert!(sent.contains(&body), "{sent}");
    assert!(rt.state.review.diff.comments.is_empty());
    assert!(!rt.state.review.diff.open);
}

#[test]
fn the_pr_diff_reads_the_pr_files() {
    let rt = runtime(scenes::diff_pr);
    assert!(rt.presented("diff-card").is_some());
    let path = rt.state.review.diff.target.clone().expect("a PR file is open");
    assert!(rt.state.review.diff_files().iter().any(|file| file.path == path));
}
