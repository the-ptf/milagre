use std::rc::Rc;
use std::sync::Arc;

use rune::{Env, Runtime};

use super::build::{Card, DividerKind, rows};
use super::summary::{activity_summary, diff_counts, format_duration, step_display_title, title_spans};
use crate::app::{State, WINDOW_SIZE};
use crate::data::fixture::{FixtureSource, NOW};
use crate::data::transcript_fixture;
use crate::data::{AgentQuestion, ChatAction, ChatStep, QuestionOption, QuestionRequest, SentAnswer, StepKind, StepStatus};
use crate::workspace::model::TranscriptItem;
use crate::workspace::view;

pub fn runtime_with(change: impl FnOnce(&mut State)) -> (Runtime<State>, FixtureSource) {
    let source = FixtureSource::new();
    let mut state = State::fixture();
    state.source = Arc::new(source.clone());
    change(&mut state);
    let mut rt = Runtime::new(state, view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.poll = crate::app::spec().poll;
    rt.frame(0.0);
    rt.frame(0.016);
    (rt, source)
}

pub fn press(rt: &mut Runtime<State>, key: &str) {
    let (x, y) = rt.find(key).unwrap_or_else(|| panic!("{key} is not drawn"));
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(0.016);
    rt.frame(1.0);
}

fn every_card() -> Vec<Card> {
    let (items, _) = rows(&transcript_fixture::messages(7, NOW));
    items
        .into_iter()
        .filter_map(|item| match item {
            TranscriptItem::Card(card) => Some(*card),
            _ => None,
        })
        .collect()
}

#[test]
fn every_message_kind_becomes_a_row() {
    let cards = every_card();
    let dividers: Vec<DividerKind> = cards
        .iter()
        .filter_map(|card| match card {
            Card::Divider { kind, .. } => Some(*kind),
            _ => None,
        })
        .collect();
    for kind in [
        DividerKind::Handoff,
        DividerKind::Compaction,
        DividerKind::Reload,
        DividerKind::AccountSwitch,
        DividerKind::LimitReset,
        DividerKind::Linked,
        DividerKind::Restore,
    ] {
        assert!(dividers.contains(&kind), "{kind:?} missing");
    }
    let has = |f: fn(&Card) -> bool| cards.iter().any(f);
    assert!(has(|c| matches!(c, Card::PrAction { label, number: 1019, .. } if label == "Resolve conflicts")));
    assert!(has(|c| matches!(c, Card::Linear { key, .. } if key == "MIL-412")));
    assert!(has(|c| matches!(c, Card::Report { from, status, .. } if from == "Linux QA" && status == "completed")));
    assert!(has(|c| matches!(c, Card::Answered(answers) if answers[0].answers[0].as_ref() == "Keep the fallback silent")));
    assert!(has(|c| matches!(c, Card::Attachments { images, files } if images.len() == 2 && files == &["onboarding.log"])));
    assert!(has(|c| matches!(c, Card::Viewed(names) if names.len() == 2)));
    assert!(has(|c| matches!(c, Card::Generated(name) if name == "intro-flow.png")));
    assert!(has(|c| matches!(c, Card::Artifact { format, .. } if format == "design")));
    assert!(has(|c| matches!(c, Card::Artifact { format, .. } if format == "html")));
    assert!(has(|c| matches!(c, Card::Limit { .. })));
}

#[test]
fn a_reply_folds_its_steps_under_one_summary() {
    let (items, keys) = rows(&transcript_fixture::messages(7, NOW));
    assert_eq!(items.len(), keys.len());
    let unique: std::collections::BTreeSet<&String> = keys.iter().collect();
    assert_eq!(unique.len(), keys.len(), "row keys are unique");
    let summaries: Vec<&str> = items
        .iter()
        .filter_map(|item| match item {
            TranscriptItem::Activity { summary, fold: Some(_), .. } => Some(summary.as_str()),
            _ => None,
        })
        .collect();
    assert!(summaries.contains(&"Thought for 13s · read 3 files · searched once · used 1 tool"), "{summaries:?}");
    assert!(summaries.contains(&"Edited 1 file · ran 2 commands"), "{summaries:?}");
}

#[test]
fn the_activity_words_match_the_desktop() {
    let step = |kind, title: &str, ms| ChatStep { kind: Some(kind), title: title.into(), duration_ms: ms, ..ChatStep::default() };
    let steps = vec![
        step(StepKind::Thinking, "Thinking", Some(13_000)),
        step(StepKind::Read, "Read `a`", None),
        step(StepKind::Read, "Read `a`", None),
        step(StepKind::Read, "Read `b`", None),
        step(StepKind::Shell, "Ran `x`", None),
        ChatStep { status: StepStatus::Failed, ..step(StepKind::Shell, "Ran `y`", None) },
        step(StepKind::Setup, "Loaded skills", None),
    ];
    assert_eq!(activity_summary(&steps, None), ("Thought for 13s · read 2 files · ran 2 commands".to_owned(), 1));
    assert_eq!(activity_summary(&[], Some(1.0)).0, "1 credit");
    assert_eq!(format_duration(134_000.0), "2m 14s");
    assert_eq!(format_duration(10.0), "1s");
    assert_eq!(title_spans("Ran `npm test` now"), vec![("Ran ".into(), false), ("npm test".into(), true), (" now".into(), false)]);
    let running = step(StepKind::Shell, "Ran `npm test`", None);
    assert_eq!(step_display_title(&running, true), "Running `npm test`");
    let mcp = ChatStep { source_server: Some("linear".into()), ..step(StepKind::Other, "get_issue", None) };
    assert_eq!(step_display_title(&mcp, false), "Linear · get_issue");
    assert_eq!(diff_counts("--- a\n+++ b\n+x\n+y\n-z\n ctx"), (2, 1));
}

#[test]
fn the_transcript_sticks_to_the_bottom_with_the_live_turn() {
    let (rt, _) = runtime_with(|_| {});
    let scroll = rt.presented("chat/scroll").expect("the transcript").0;
    let working = rt.presented("chat/working").expect("the Working line").0;
    assert!(working[1] + working[3] <= scroll[1] + scroll[3] + 0.5, "{working:?} in {scroll:?}");
    assert!(rt.presented("chat/approval/approval-1").is_some(), "the approval draws inline");
    assert!(rt.presented("chat/live/fold/step/live-3").is_some(), "folded, the fold shows its running step");
    assert!(rt.presented("chat/live/fold/step/live-0").is_none());
    assert!(rt.presented("chat/row/earlier").is_none(), "Show earlier is far above, not built");
    let tree = format!("{:?}", rt.accessibility_tree());
    assert!(tree.contains("Waiting for you, 2m 0s"), "the timer counts from the run's start");
}

#[test]
fn the_timer_ticks_on_the_frame_clock() {
    let (mut rt, _) = runtime_with(|_| {});
    rt.frame(5.0);
    rt.frame(0.016);
    let tree = format!("{:?}", rt.accessibility_tree());
    assert!(tree.contains("2m 5s"), "five seconds later");
}

#[test]
fn allow_once_answers_the_approval_and_the_card_goes() {
    let (mut rt, source) = runtime_with(|_| {});
    press(&mut rt, "chat/approval/approval-1/once");
    let sent = source.actions();
    assert!(
        matches!(&sent[..], [ChatAction::RespondPermission { request_id, answer: SentAnswer::Allow, .. }] if request_id.as_ref() == "approval-1")
    );
    assert!(rt.presented("chat/approval/approval-1").is_none());
    let tree = format!("{:?}", rt.accessibility_tree());
    assert!(tree.contains("Working, 2m"), "no longer waiting");
}

#[test]
fn always_allow_and_deny_send_their_answers() {
    for (button, answer) in [("always", SentAnswer::AllowForChat), ("deny", SentAnswer::Deny)] {
        let (mut rt, source) = runtime_with(|_| {});
        press(&mut rt, &format!("chat/approval/approval-1/{button}"));
        assert!(matches!(source.actions()[..], [ChatAction::RespondPermission { answer: sent, .. }] if sent == answer));
    }
}

#[test]
fn the_fold_opens_on_its_steps_and_a_step_on_its_details() {
    let (mut rt, _) = runtime_with(|_| {});
    press(&mut rt, "chat/live/fold/header");
    assert!(rt.state.chat_column.live_open);
    assert!(rt.presented("chat/live/fold/step/live-0").is_some(), "every step shows");
    press(&mut rt, "chat/live/fold/step/live-2");
    let detail = rt.presented("chat/live/fold/step/live-2/detail").expect("the command and its output").0;
    assert!(detail[3] > 20.0);
    press(&mut rt, "chat/live/fold/step/live-2");
    assert!(rt.presented("chat/live/fold/step/live-2/detail").is_none());
}

#[test]
fn a_question_card_sends_the_picked_answer() {
    let (mut rt, source) = runtime_with(|s| {
        let model = Rc::make_mut(&mut s.model);
        let run = model.chat.thread.run.as_mut().expect("a run");
        run.approvals.clear();
        run.questions.push(QuestionRequest {
            request_id: "question-9".into(),
            questions: vec![AgentQuestion {
                id: "q1".into(),
                header: "Fallback".into(),
                question: "Say when it fell back?".into(),
                options: vec![
                    QuestionOption { label: "Silent".into(), description: Some("Log only.".into()) },
                    QuestionOption { label: "Say so".into(), description: None },
                ],
                multi_select: false,
                allow_other: true,
                secret: false,
            }],
            ..QuestionRequest::default()
        });
    });
    assert!(rt.presented("chat/question/question-9").is_some());
    press(&mut rt, "chat/question/question-9/q1/Silent");
    press(&mut rt, "chat/question/question-9/submit");
    match &source.actions()[..] {
        [ChatAction::AnswerQuestion { request_id, answers: Some(answers), .. }] => {
            assert_eq!(request_id.as_ref(), "question-9");
            assert_eq!(answers[0].1, vec![Arc::<str>::from("Silent")]);
        }
        other => panic!("{other:?}"),
    }
    assert!(rt.presented("chat/question/question-9").is_none());
}

#[test]
fn show_earlier_prepends_a_page_and_keeps_the_rows_keys() {
    let (mut rt, _) = runtime_with(|_| {});
    let before = rt.state.model.chat.thread.clone();
    assert!(before.has_more);
    rt.update(|s, _| super::state::load_earlier(s));
    let after = &rt.state.model.chat.thread;
    assert!(after.messages.len() > before.messages.len());
    assert_eq!(after.messages[after.messages.len() - before.messages.len()..], before.messages[..]);
    assert!(after.keys.ends_with(&before.keys), "the rows already read keep their keys");
    assert_eq!(rt.state.model.chat.items.len(), after.keys.len());
    while rt.state.model.chat.thread.has_more {
        rt.update(|s, _| super::state::load_earlier(s));
    }
    assert_eq!(rt.state.model.chat.thread.messages.len(), transcript_fixture::len());
}

#[test]
fn an_image_opens_in_the_lightbox() {
    let (mut rt, _) = runtime_with(|_| {});
    rt.update(|s, _| s.chat_column.preview = Some("fedora-intro.png".into()));
    rt.frame(0.016);
    assert!(rt.presented("chat/lightbox").is_some());
    rt.key(rune::KeyEvent { key: rune::Key::Escape, mods: rune::Mods::default() });
    rt.frame(0.016);
    rt.frame(1.0);
    assert!(rt.state.chat_column.preview.is_none(), "Escape closes it");
    assert!(rt.presented("chat/lightbox").is_none());
}

#[test]
fn a_failed_action_shows_a_notice_that_dismisses() {
    let (mut rt, _) = runtime_with(|_| {});
    rt.update(|s, _| s.chat_column.error = Some("This computer can't agent:interrupt yet.".into()));
    rt.frame(0.016);
    rt.frame(1.0);
    assert!(rt.presented("chat/notice").is_some());
    press(&mut rt, "chat/notice/close");
    assert!(rt.state.chat_column.error.is_none());
}

#[test]
fn opening_another_chat_starts_the_column_over() {
    let (mut rt, _) = runtime_with(|_| {});
    press(&mut rt, "chat/live/fold/header");
    let other = rt.state.model.rows.iter().find(|row| row.key != rt.state.model.chat.key).expect("another Chat").key.clone();
    rt.update(|s, _| s.open_chat(&other));
    rt.frame(0.016);
    assert!(!rt.state.chat_column.live_open);
    assert_eq!(rt.state.chat_column.chat, other);
}

#[test]
fn the_rows_are_reachable_by_assistive_tech() {
    let (rt, _) = runtime_with(|_| {});
    let tree = format!("{:?}", rt.accessibility_tree());
    for label in ["Allow once", "Always allow", "Deny", "Resolve conflicts", "Tasks 4/6", "Undo"] {
        assert!(tree.contains(label), "{label} is not in the tree");
    }
}
