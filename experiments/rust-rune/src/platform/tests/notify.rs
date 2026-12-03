use crate::platform::notify::{ChatEvent, MemorySink, Notifier};

const CHAT: &str = "/work/app#7";
const OTHER: &str = "/work/app#8";

fn request(id: &str) -> ChatEvent {
    ChatEvent::Request { id: id.into() }
}

fn ended(body: &str) -> ChatEvent {
    ChatEvent::TurnEnded { failed: false, body: body.into() }
}

#[test]
fn an_open_request_badges_and_notifies_once_while_away() {
    let (mut notifier, mut sink) = (Notifier::default(), MemorySink::default());
    notifier.observe(CHAT, &request("q1"), &mut sink);
    assert_eq!(notifier.badge_count(), 1);
    assert!(notifier.notify(CHAT, "q1", "Fix the build", "Which branch?", false, &mut sink));
    assert!(!notifier.notify(CHAT, "q1", "Fix the build", "Which branch?", false, &mut sink));
    assert_eq!(sink.posted.len(), 1);
    assert_eq!(sink.posted[0].title, "Fix the build");
    assert_eq!(sink.posted[0].body, "Which branch?");
    assert_eq!(sink.posted[0].chat, CHAT);

    notifier.observe(CHAT, &ChatEvent::Resolved { id: "q1".into() }, &mut sink);
    assert_eq!(sink.removed, vec![sink.posted[0].id.clone()]);
    assert_eq!(notifier.badge_count(), 0);
    assert_eq!(sink.badges, vec![1, 0]);
}

#[test]
fn nothing_posts_while_the_app_is_in_front_or_quiet() {
    let (mut notifier, mut sink) = (Notifier::default(), MemorySink::default());
    notifier.observe(CHAT, &request("q1"), &mut sink);
    assert!(!notifier.notify(CHAT, "q1", "t", "b", true, &mut sink));
    notifier.settings.quiet = true;
    assert!(!notifier.notify(CHAT, "q1", "t", "b", false, &mut sink));
    assert!(!notifier.notify(CHAT, "unknown", "t", "b", false, &mut sink));
    assert!(sink.posted.is_empty());
}

#[test]
fn a_finished_turn_takes_its_open_requests_back() {
    let (mut notifier, mut sink) = (Notifier::default(), MemorySink::default());
    notifier.observe(CHAT, &request("q1"), &mut sink);
    notifier.notify(CHAT, "q1", "t", "b", false, &mut sink);
    notifier.observe(CHAT, &ChatEvent::TurnCancelled, &mut sink);
    assert_eq!(sink.removed.len(), 1);
    assert_eq!(notifier.badge_count(), 0);
}

#[test]
fn a_completed_turn_is_told_when_the_window_asks() {
    let (mut notifier, mut sink) = (Notifier::default(), MemorySink::default());
    notifier.observe(CHAT, &ended("All **tests** pass."), &mut sink);
    assert!(notifier.notify_completion(CHAT, Some("Fix the build"), false, false, &mut sink));
    assert_eq!(sink.posted[0].title, "Fix the build");
    assert_eq!(sink.posted[0].body, "All tests pass.");
    assert!(!notifier.notify_completion(CHAT, Some("Fix the build"), false, false, &mut sink));
}

#[test]
fn a_failed_turn_says_so() {
    let (mut notifier, mut sink) = (Notifier::default(), MemorySink::default());
    notifier.observe(CHAT, &ChatEvent::TurnEnded { failed: true, body: String::new() }, &mut sink);
    notifier.notify_completion(CHAT, None, false, false, &mut sink);
    assert_eq!(sink.posted[0].title, "Milagre");
    assert!(sink.posted[0].body.starts_with("Turn failed"));
}

#[test]
fn a_turn_still_running_is_told_when_it_ends() {
    let (mut notifier, mut sink) = (Notifier::default(), MemorySink::default());
    assert!(!notifier.notify_completion(CHAT, Some("Long job"), true, false, &mut sink));
    notifier.observe(CHAT, &ended("Done."), &mut sink);
    assert_eq!(sink.posted.len(), 1);
    assert_eq!(sink.posted[0].title, "Long job");
}

#[test]
fn the_open_chat_in_front_isnt_told() {
    let (mut notifier, mut sink) = (Notifier::default(), MemorySink::default());
    notifier.sync(Some("/work/app"), Some(CHAT), &[], &mut sink);
    notifier.observe(CHAT, &ended("Done."), &mut sink);
    assert!(!notifier.notify_completion(CHAT, None, false, true, &mut sink));
    notifier.observe(OTHER, &ended("Done."), &mut sink);
    assert!(notifier.notify_completion(OTHER, None, false, true, &mut sink));
}

#[test]
fn unread_chats_count_per_project_and_stale_notices_go() {
    let (mut notifier, mut sink) = (Notifier::default(), MemorySink::default());
    notifier.sync(Some("/work/app"), None, &[CHAT.into(), OTHER.into(), "/elsewhere#1".into()], &mut sink);
    assert_eq!(notifier.badge_count(), 2);
    notifier.sync(Some("/work/site"), None, &["/work/site#3".into()], &mut sink);
    assert_eq!(notifier.badge_count(), 3);

    notifier.observe(CHAT, &ended("Done."), &mut sink);
    notifier.notify_completion(CHAT, None, false, false, &mut sink);
    let posted = sink.posted[0].id.clone();
    notifier.sync(Some("/work/app"), None, &[OTHER.into()], &mut sink);
    assert_eq!(sink.removed, vec![posted]);
    assert_eq!(notifier.badge_count(), 2);
}

#[test]
fn hidden_chats_never_count_or_notify() {
    let (mut notifier, mut sink) = (Notifier::default(), MemorySink::default());
    notifier.set_hidden([CHAT.to_string()], &mut sink);
    notifier.observe(CHAT, &request("q1"), &mut sink);
    assert_eq!(notifier.badge_count(), 0);
    assert!(!notifier.notify(CHAT, "q1", "t", "b", false, &mut sink));
}

#[test]
fn the_badge_setting_and_a_custom_chime() {
    let (mut notifier, mut sink) = (Notifier::default(), MemorySink::default());
    notifier.settings.show_dock_badge = false;
    notifier.settings.chime = "bell".into();
    notifier.observe(CHAT, &request("q1"), &mut sink);
    assert_eq!(notifier.badge_count(), 0);
    assert!(notifier.notify(CHAT, "q1", "t", "b", false, &mut sink));
    assert!(sink.posted[0].silent);
    assert_eq!(sink.chimes, vec!["bell".to_string()]);
}

#[test]
fn long_titles_are_cut() {
    let (mut notifier, mut sink) = (Notifier::default(), MemorySink::default());
    notifier.observe(CHAT, &request("q1"), &mut sink);
    notifier.notify(CHAT, "q1", &"x".repeat(300), "b", false, &mut sink);
    assert_eq!(sink.posted[0].title.chars().count(), 120);
    assert!(sink.posted[0].title.ends_with('…'));
}
