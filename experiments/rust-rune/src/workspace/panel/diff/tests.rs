use crate::data::Delivery;
use crate::data::review::fixture::ReviewFixture;
use crate::data::review::fixture::pr::Variant;
use crate::workspace::panel::changes::scenes;
use crate::workspace::panel::changes::tests::{click, key_with, recorded, runtime, sent, step, tree};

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
    let (mut rt, source) = recorded(scenes::diff, ReviewFixture::default(), false);
    assert_eq!(rt.state.review.diff.comments.len(), 1);
    let (body, path) = (rt.state.review.diff.comments[0].body.clone(), rt.state.review.diff.comments[0].path.clone());
    rt.state.composer.edit = rune::TextEdit::new("Half a thought");
    assert!(tree(&rt).contains(&body));
    assert!(tree(&rt).contains("Send 1 comment"));
    click(&mut rt, "diff/send");
    let [(message, Delivery::Now)] = &sent(&source)[..] else { panic!("one message now: {:?}", sent(&source)) };
    assert!(message.contains(&body) && message.contains(&path), "{message}");
    assert!(rt.state.composer.running, "the message starts the turn");
    assert_eq!(rt.state.composer.edit.text, "Half a thought", "the prompt stays as typed");
    assert!(rt.state.review.diff.comments.is_empty());
    assert!(!rt.state.review.diff.open);
}

#[test]
fn comments_sent_while_a_turn_runs_follow_the_composer_rules_and_stay_when_they_cannot_go() {
    let (mut rt, source) = recorded(scenes::diff, ReviewFixture::default(), true);
    rt.state.composer.follow_ups = Delivery::Queue;
    click(&mut rt, "diff/send");
    assert!(matches!(&sent(&source)[..], [(_, Delivery::Queue)]), "queued behind the turn");
    assert_eq!(rt.state.composer.queued.len(), 1);

    let (mut rt, source) = recorded(scenes::diff, ReviewFixture::default(), true);
    rt.state.composer.follow_ups = Delivery::Now;
    click(&mut rt, "diff/send");
    assert!(matches!(&sent(&source)[..], [(_, Delivery::Now)]), "steered into the turn");
    assert!(rt.state.composer.queued.is_empty());

    let (mut rt, source) = recorded(scenes::diff, ReviewFixture::default(), false);
    rt.state.composer.chat = None;
    click(&mut rt, "diff/send");
    assert!(sent(&source).is_empty());
    assert_eq!(rt.state.review.diff.comments.len(), 1, "the comments wait for a send that went");
}

#[test]
fn the_pr_diff_reads_the_pr_files() {
    let rt = runtime(scenes::diff_pr);
    assert!(rt.presented("diff-card").is_some());
    let path = rt.state.review.diff.target.clone().expect("a PR file is open");
    assert!(rt.state.review.diff_files().iter().any(|file| file.path == path));
}

#[test]
fn fix_in_chat_sends_the_thread_to_the_chat_and_closes_the_diff() {
    let review = ReviewFixture { pr: Some(Variant::Ready), ..ReviewFixture::default() };
    let (mut rt, source) = recorded(scenes::diff_pr, review, false);
    let fix = key_with(&rt, "/fix").expect("an open thread offers Fix in Chat");
    click(&mut rt, &fix);
    let [(message, Delivery::Now)] = &sent(&source)[..] else { panic!("one message now: {:?}", sent(&source)) };
    assert!(message.contains("PR #"), "{message}");
    assert!(!rt.state.review.diff.open);
}
