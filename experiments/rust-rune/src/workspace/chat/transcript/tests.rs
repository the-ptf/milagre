use std::sync::Arc;

use rune::{Env, Key, KeyEvent, Runtime};

use super::build::{Card, DividerKind, attachments, rows};
use super::summary::{activity_summary, diff_counts, format_duration, step_display_title, title_spans};
use crate::app::{State, WINDOW_SIZE};
use crate::data::fixture::{FixtureSource, NOW};
use crate::data::transcript_fixture;
use crate::data::{
    AgentQuestion, AnsweredQuestion, ChatAction, ChatMessage, ChatStep, QuestionAnswer, QuestionOption, QuestionRequest, Role, SentAnswer,
    StepKind, StepStatus,
};
use crate::logic::marks::display_clock::format_elapsed;
use crate::test_support::tree;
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

fn element_text(rt: &Runtime<State>, key: &str) -> Option<String> {
    rt.elements().into_iter().find(|e| e.key.as_deref() == Some(key)).and_then(|e| e.text)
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

fn without_run(s: &mut State) {
    s.model.edit_chat(|chat| chat.thread.run = None);
}

fn asking(questions: Vec<AgentQuestion>) -> impl FnOnce(&mut State) {
    move |s: &mut State| {
        s.model.edit_chat(|chat| {
            let run = chat.thread.run.as_mut().expect("a run");
            run.approvals.clear();
            run.questions.push(QuestionRequest { request_id: "question-9".into(), questions, ..QuestionRequest::default() });
        });
    }
}

fn question(id: &str, labels: &[&str], multi_select: bool) -> AgentQuestion {
    AgentQuestion {
        id: id.into(),
        header: "Fallback".into(),
        question: "Say when it fell back?".into(),
        options: labels.iter().map(|label| QuestionOption { label: (*label).into(), description: Some("Log only.".into()) }).collect(),
        multi_select,
        allow_other: true,
        secret: false,
    }
}

fn answers_sent(source: &FixtureSource) -> Option<Vec<QuestionAnswer>> {
    match &source.actions()[..] {
        [ChatAction::AnswerQuestion { request_id, answers, .. }] if request_id.as_ref() == "question-9" => answers.clone(),
        other => panic!("{other:?}"),
    }
}

#[test]
fn every_message_kind_becomes_a_row() {
    let cards = every_card();
    let dividers: Vec<(DividerKind, &str)> = cards
        .iter()
        .filter_map(|card| match card {
            Card::Divider { kind, text, .. } => Some((*kind, text.as_str())),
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
        assert!(dividers.iter().any(|(k, _)| *k == kind), "{kind:?} missing");
    }
    let texts: Vec<&str> = dividers.iter().map(|(_, text)| *text).collect();
    for text in ["Context handoff from Claude to Codex", "Context compacted: 182k → 24k", "Chat reloaded"] {
        assert!(texts.contains(&text), "{text} not in {texts:?}");
    }
    let has = |f: fn(&Card) -> bool| cards.iter().any(f);
    assert!(has(|c| matches!(c, Card::PrAction { label, number: 1019, .. } if label == "Resolve conflicts")));
    assert!(has(|c| matches!(c, Card::Linear { key, .. } if key == "MIL-412")));
    assert!(has(|c| matches!(c, Card::Report { from, status, .. } if from == "Linux QA" && status == "completed")));
    assert!(has(|c| matches!(c, Card::Answered(answers) if answers[0].answers[0].as_ref() == "Keep the fallback silent")));
    assert!(has(|c| matches!(c, Card::Viewed(names) if names.len() == 2)));
    assert!(has(|c| matches!(c, Card::Generated(name) if name == "intro-flow.png")));
    assert!(has(|c| matches!(c, Card::Artifact { format, .. } if format == "design")));
    assert!(has(|c| matches!(c, Card::Artifact { format, .. } if format == "html")));
    assert!(has(|c| matches!(c, Card::Limit { .. })));
    assert!(!has(|c| matches!(c, Card::Attachments { .. })), "attachments draw inside the bubble, not as a row");
    let messages = transcript_fixture::messages(7, NOW);
    let sent = messages.iter().find(|m| !m.images.is_empty()).expect("a message with images");
    assert!(matches!(attachments(sent), Card::Attachments { images, files } if images.len() == 2 && files == ["onboarding.log"]));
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
    assert_eq!(format_elapsed(125_000.0), "2m 05s");
    assert_eq!(format_elapsed(3_725_000.0), "1h 02m 05s");
    assert_eq!(title_spans("Ran `npm test` now"), vec![("Ran ".into(), false), ("npm test".into(), true), (" now".into(), false)]);
    let running = step(StepKind::Shell, "Ran `npm test`", None);
    assert_eq!(step_display_title(&running, true, false), "Running `npm test`");
    let described = ChatStep { description: Some("Run the onboarding check".into()), ..running.clone() };
    assert_eq!(step_display_title(&described, true, false), "Run the onboarding check");
    assert_eq!(diff_counts("--- a\n+++ b\n+x\n+y\n-z\n ctx"), (2, 1));
}

#[test]
fn the_transcript_sticks_to_the_bottom_with_the_running_turn() {
    let (rt, _) = runtime_with(|_| {});
    let scroll = rt.presented("chat/scroll").expect("the transcript").0;
    let step = rt.presented("chat/fold/live.g/step/live-3").expect("the running call").0;
    assert!(step[1] + step[3] <= scroll[1] + scroll[3] + 0.5, "{step:?} in {scroll:?}");
    assert!(rt.presented("chat/approval/approval-1").is_some(), "the approval draws on its tool row");
    assert!(rt.presented("chat/fold/live.f/header").is_some(), "the calls before the text fold");
    assert!(rt.presented("chat/fold/live.f/step/live-0").is_none(), "folded");
    assert!(rt.presented("chat/run").is_none(), "no run indicator while the turn asks");
    assert!(rt.presented("chat/row/earlier").is_none(), "Show earlier is far above, not built");
}

#[test]
fn allow_once_answers_the_approval_and_the_indicator_counts_up() {
    let (mut rt, source) = runtime_with(|_| {});
    press(&mut rt, "chat/approval/approval-1/once");
    let sent = source.actions();
    assert!(
        matches!(&sent[..], [ChatAction::RespondPermission { request_id, answer: SentAnswer::Allow, .. }] if request_id.as_ref() == "approval-1")
    );
    assert!(rt.presented("chat/approval/approval-1/status").is_some(), "the buttons give way to the status");
    assert!(tree(&rt).contains("Allowing…"), "the card says so until the run drops the request");
    assert!(rt.presented("chat/run").is_some(), "the run indicator is back");
    assert!(tree(&rt).contains("Working with"), "{}", tree(&rt));
    let at_open = elapsed(&rt);
    assert!(at_open.starts_with("2m 0"), "{at_open}");
    rt.frame(5.0);
    rt.frame(0.016);
    let later = elapsed(&rt);
    assert_ne!(at_open, later, "the timer ticks on the frame clock");
    assert!(later.starts_with("2m 0") || later.starts_with("2m 1"), "{later}");
}

/// The run indicator's clock as painted: built into its element, then advanced in place each second.
fn elapsed(rt: &Runtime<State>) -> String {
    let built = element_text(rt, "chat/run/elapsed").expect("the elapsed time");
    rt.state.chat_column.ticks.label("chat/run/elapsed").unwrap_or(built)
}

#[test]
fn the_run_clock_ticks_without_building_the_view_again() {
    let (mut rt, _) = runtime_with(|s| {
        s.model.edit_chat(|chat| {
            let run = chat.thread.run.as_mut().expect("the fixture's run");
            run.steps.clear();
            run.approvals.clear();
        });
    });
    rt.frame(1.0);
    let (rebuilds, at) = (rt.stats.rebuilds, elapsed(&rt));
    for _ in 0..3 {
        rt.frame(1.0);
    }
    assert_ne!(elapsed(&rt), at, "the clock moved");
    assert_eq!(rt.stats.rebuilds, rebuilds, "only the clock repaints while its label keeps its shape");
}

#[test]
fn nothing_ticks_under_settings() {
    let (mut rt, _) = runtime_with(|_| {});
    press(&mut rt, "chat/approval/approval-1/once");
    let before = seconds(&elapsed(&rt));
    rt.update(|s, _| s.open_settings(None));
    rt.frame(0.016);
    rt.frame(1.0);
    let rebuilds = rt.stats.rebuilds;
    for _ in 0..10 {
        rt.frame(1.0);
    }
    assert_eq!(rt.stats.rebuilds, rebuilds, "no rebuild each second while Settings covers the transcript");
    rt.update(|s, _| s.close_settings());
    rt.frame(0.016);
    let after = seconds(&elapsed(&rt));
    assert!(after >= before + 10, "the clock caught up once the transcript showed again: {before}s, then {after}s");
}

#[test]
fn a_build_plans_its_rows_once_and_keeps_the_saved_ones() {
    use super::view::{PLANS, SAVED_ROW_BUILDS};
    let (mut rt, _) = runtime_with(|_| {});
    rt.frame(1.0);
    assert!(SAVED_ROW_BUILDS.get() > 0, "the saved messages on screen were built");
    let rebuilds = rt.stats.rebuilds;
    PLANS.set(0);
    SAVED_ROW_BUILDS.set(0);
    rt.update(|s, _| s.chat_column.live_calls_open = !s.chat_column.live_calls_open);
    rt.frame(0.016);
    let builds = rt.stats.rebuilds - rebuilds;
    assert!(builds > 0, "the running turn built again");
    assert_eq!(PLANS.get() as u64, builds, "one plan for the list's keys and every row of a build");
    assert_eq!(SAVED_ROW_BUILDS.get(), 0, "the saved messages were kept");
    rt.update(|s, _| s.markdown.copied = Some(("chat/item/0/b0/code/0".into(), f64::MAX)));
    rt.frame(0.016);
    assert!(SAVED_ROW_BUILDS.get() > 0, "a change a saved row reads builds it again");
}

fn seconds(elapsed: &str) -> u64 {
    elapsed
        .split(' ')
        .map(|part| {
            let value: u64 = part.trim_end_matches(|c: char| !c.is_ascii_digit()).parse().unwrap_or(0);
            if part.ends_with('m') { value * 60 } else { value }
        })
        .sum()
}

#[test]
fn the_run_timer_keeps_counting_when_the_chat_opens_again() {
    let (mut rt, _) = runtime_with(|_| {});
    let open = rt.state.model.chat.key.clone();
    press(&mut rt, "chat/approval/approval-1/once");
    rt.frame(30.0);
    rt.frame(0.016);
    let before = seconds(&elapsed(&rt));
    let other = rt.state.model.rows.iter().find(|row| row.key != open).expect("another Chat").key.clone();
    rt.update(|s, _| s.open_chat(&other));
    rt.frame(0.016);
    rt.update(|s, _| s.open_chat(&open));
    rt.frame(0.016);
    rt.frame(0.016);
    let after = seconds(&elapsed(&rt));
    assert!(after >= before, "the timer went back from {before}s to {after}s");
}

/// What a reader hears for the element keyed `key`: its name, then its description.
fn spoken(rt: &Runtime<State>, key: &str) -> Option<(String, Option<String>)> {
    fn find(node: &serde_json::Value, key: &str) -> Option<(String, Option<String>)> {
        if node["key"].as_str() == Some(key) {
            return Some((node["name"].as_str()?.to_owned(), node["description"].as_str().map(str::to_owned)));
        }
        node["children"].as_array()?.iter().find_map(|child| find(child, key))
    }
    find(&rt.accessibility_json(), key)
}

#[test]
fn an_idle_running_turn_builds_nothing_while_its_clocks_tick() {
    let (mut rt, _) = runtime_with(|_| {});
    press(&mut rt, "chat/fold/live.f/header");
    rt.frame(1.0);
    let (header, call) = ("chat/fold/live.f/header", "chat/fold/live.g/step/live-3/duration");
    let (name, said) = spoken(&rt, header).expect("the fold header's name");
    let (time, _) = spoken(&rt, call).expect("the running call's time");
    let width = |rt: &Runtime<State>| rt.state.chat_column.ticks.label(call).map(|label| label.chars().count());
    let (rebuilds, before) = (rt.stats.rebuilds, width(&rt));
    for _ in 0..6 {
        rt.frame(1.0);
    }
    assert_eq!(width(&rt), before, "the clock kept its width, which a build reserves");
    assert_eq!(rt.stats.rebuilds, rebuilds, "six seconds of a running turn built the view {} times", rt.stats.rebuilds - rebuilds);
    let ticks = &rt.state.chat_column.ticks;
    assert_eq!(spoken(&rt, header), Some((name, said)), "the answered group before the running call holds still");
    assert_eq!(ticks.label("chat/fold/live.f/duration"), None, "only the live group's calls keep time");
    let (later, _) = spoken(&rt, call).expect("the running call's time");
    assert_ne!(later, time, "a reader hears the call's time move");
    assert_eq!(Some(later), ticks.label(call));
}

#[test]
fn a_clock_that_takes_another_shape_builds_the_transcript_for_its_wider_box() {
    let (mut rt, _) = runtime_with(|_| {});
    rt.frame(1.0);
    let key = "chat/fold/live.g/step/live-3/duration";
    let shape = |label: &str| label.chars().map(|c| if c.is_ascii_digit() { '0' } else { c }).collect::<String>();
    let label = |rt: &Runtime<State>| rt.state.chat_column.ticks.label(key).expect("the call's clock");
    let narrow = |label: &str| shape(label).chars().count();
    while narrow(&label(&rt)) >= narrow("0m 00s") {
        rt.frame(1.0);
    }
    rt.frame(0.016);
    let (start, width) = (label(&rt), rt.presented(key).expect("the call's clock").0[2]);
    let builds = crate::ui::zone::builds("chat/scroll");
    while shape(&label(&rt)) == shape(&start) {
        assert_eq!(crate::ui::zone::builds("chat/scroll"), builds, "{} kept the shape of {start}", label(&rt));
        rt.frame(1.0);
    }
    rt.frame(0.016);
    assert!(crate::ui::zone::builds("chat/scroll") > builds, "{start} became {}", label(&rt));
    assert_eq!(element_text(&rt, key), Some(label(&rt)), "built with the label that changed shape");
    assert!(rt.presented(key).expect("the fold's clock").0[2] > width, "{start} became {}, in a wider box", label(&rt));
}

#[test]
fn a_fold_header_hugs_its_content_instead_of_filling_the_column() {
    let (rt, _) = runtime_with(|_| {});
    let header = rt.presented("chat/fold/live.f/header").expect("the folded calls").0;
    let column = rt.presented("chat/scroll").expect("the transcript").0;
    assert!(header[2] < column[2] / 2.0, "the header {header:?} ends with its content, not at the column's edge {column:?}");
}

#[test]
fn a_fold_header_is_named_by_what_it_shows() {
    let (mut rt, _) = runtime_with(|_| {});
    press(&mut rt, "chat/fold/live.f/header");
    let elements = rt.elements();
    for key in ["chat/fold/live.f/header", "chat/fold/live.f/step/live-2"] {
        let at = elements.iter().position(|e| e.key.as_deref() == Some(key)).unwrap_or_else(|| panic!("{key} is not drawn"));
        let (name, description) = spoken(&rt, key).unwrap_or_else(|| panic!("{key} has no name"));
        let heard = format!("{name}, {}", description.unwrap_or_default());
        let inside = |mut index: usize| loop {
            match elements[index].parent {
                Some(parent) if parent == at => return true,
                Some(parent) => index = parent,
                None => return false,
            }
        };
        let shown: Vec<String> = (0..elements.len())
            .filter(|index| inside(*index))
            .filter_map(|index| elements[index].text.clone())
            .map(|text| text.trim().to_owned())
            .filter(|text| !text.is_empty())
            .collect();
        assert!(!shown.is_empty(), "{key} shows no text");
        for text in shown {
            assert!(heard.contains(&text), "{key} reads {heard:?} but shows {text:?}");
        }
    }
}

#[test]
fn a_commands_output_starts_at_its_first_line() {
    let step =
        ChatStep { kind: Some(StepKind::Shell), detail: Some("$ npm run build:desktop\n\nbuilt in 41.2s".into()), ..ChatStep::default() };
    let sections = super::summary::step_sections(&step);
    assert_eq!(sections.input, "npm run build:desktop");
    assert_eq!(sections.output, "built in 41.2s");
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
    press(&mut rt, "chat/fold/live.f/header");
    assert!(rt.state.chat_column.open_folds.contains("chat/fold/live.f"));
    assert!(rt.presented("chat/fold/live.f/step/live-0").is_some(), "every step shows");
    press(&mut rt, "chat/fold/live.f/step/live-2");
    let detail = rt.presented("chat/fold/live.f/step/live-2/detail").expect("the command and its output").0;
    assert!(detail[3] > 20.0);
    press(&mut rt, "chat/fold/live.f/step/live-2");
    assert!(rt.presented("chat/fold/live.f/step/live-2/detail").is_none());
    press(&mut rt, "chat/fold/live.f/header");
    assert!(rt.presented("chat/fold/live.f/step/live-0").is_none(), "folds again");
}

#[test]
fn calls_after_the_text_move_into_the_run_indicator() {
    let (mut rt, _) = runtime_with(|s| s.model.edit_chat(|chat| chat.thread.run.as_mut().expect("a run").approvals.clear()));
    assert!(rt.presented("chat/run/calls").is_some(), "the indicator names the running call");
    assert!(rt.presented("chat/fold/live.g/step/live-3").is_none(), "the transcript leaves it out");
    assert!(rt.presented("chat/fold/live.f/header").is_some(), "calls before the text stay");
    assert!(tree(&rt).contains("Show running calls"));
    press(&mut rt, "chat/run/calls");
    assert!(rt.presented("chat/run/steps").is_some());
    assert!(rt.presented("chat/run/step/live-3").is_some());
    press(&mut rt, "chat/run/calls");
    assert!(rt.presented("chat/run/steps").is_none());
}

#[test]
fn a_lone_question_sends_on_its_pick() {
    let (mut rt, source) = runtime_with(asking(vec![question("q1", &["Silent", "Say so"], false)]));
    assert!(rt.presented("chat/question/question-9").is_some());
    assert!(rt.presented("chat/run").is_none(), "the indicator hides while the agent asks");
    press(&mut rt, "chat/question/question-9/q1/Silent");
    let answers = answers_sent(&source).expect("answers");
    assert_eq!(answers, vec![(Arc::from("q1"), vec![Arc::<str>::from("Silent")])]);
    assert!(rt.presented("chat/question/question-9").is_none());
    assert!(rt.presented("chat/run").is_some());
}

#[test]
fn the_question_heads_the_composer_and_its_answer_takes_the_prompts_place() {
    let (rt, _) = runtime_with(asking(vec![question("q1", &["Silent"], true)]));
    let card = rt.presented("composer").expect("the composer").0;
    let banner = rt.presented("chat/question/question-9").expect("the question").0;
    let field = rt.presented("chat/question/question-9/field").expect("the answer").0;
    let inside = |r: [f32; 4]| r[1] >= card[1] && r[1] + r[3] <= card[1] + card[3];
    assert!(inside(banner) && inside(field), "both sit in the composer card");
    assert!(banner[1] < field[1], "the banner heads it");
    assert!(rt.presented("composer/input").is_none(), "the prompt gives way to the answer");
    assert!(rt.presented("composer/send").is_none(), "Send answers instead");
    assert!(rt.presented("chat/question/question-9/send").is_some());
}

#[test]
fn several_questions_advance_on_each_pick_and_send_together() {
    let (mut rt, source) = runtime_with(asking(vec![question("q1", &["Silent", "Say so"], false), question("q2", &["Yes", "No"], false)]));
    press(&mut rt, "chat/question/question-9/q1/Say so");
    assert!(source.actions().is_empty(), "the first pick moves on");
    assert_eq!(rt.state.chat_column.question_tab, 1);
    press(&mut rt, "chat/question/question-9/q2/No");
    assert!(source.actions().is_empty(), "the last one waits for Send");
    press(&mut rt, "chat/question/question-9/send");
    let answers = answers_sent(&source).expect("answers");
    assert_eq!(answers, vec![(Arc::from("q1"), vec![Arc::<str>::from("Say so")]), (Arc::from("q2"), vec![Arc::<str>::from("No")])]);
}

#[test]
fn a_typed_answer_sends_and_skip_dismisses() {
    let (mut rt, source) = runtime_with(asking(vec![question("q1", &["Silent"], true)]));
    press(&mut rt, "chat/question/question-9/field");
    rt.key(KeyEvent::from(Key::Text("Say it once".into())));
    rt.frame(0.016);
    press(&mut rt, "chat/question/question-9/send");
    assert_eq!(answers_sent(&source).expect("answers"), vec![(Arc::from("q1"), vec![Arc::<str>::from("Say it once")])]);

    let (mut rt, source) = runtime_with(asking(vec![question("q1", &["Silent"], false)]));
    press(&mut rt, "chat/question/question-9/skip");
    assert_eq!(answers_sent(&source), None, "Skip dismisses the question");
    assert_eq!(rt.state.chat_column.sent.get("question-9"), Some(&SentAnswer::Dismissed));
}

#[test]
fn the_latest_message_offers_copy_and_fork_and_a_click_moves_them() {
    let (mut rt, source) = runtime_with(without_run);
    let messages = &rt.state.model.chat.thread.messages;
    let last = messages.last().expect("a message").id;
    let reply = messages[messages.len() - 2].id;
    let bubble = rt
        .elements()
        .into_iter()
        .filter_map(|e| e.key)
        .find(|k| k.starts_with("chat/item/") && k.ends_with("/fork"))
        .expect("Fork on the bubble");
    let bubble = bubble.trim_end_matches("/fork").to_owned();
    assert!(rt.presented(&format!("{bubble}/copy")).is_some(), "Copy beside it");
    assert!(rt.presented(&format!("chat/row/m{reply}/actions/copy")).is_none(), "only the active message offers them");
    press(&mut rt, &format!("{bubble}/fork"));
    assert!(source.actions().iter().any(|a| matches!(a, ChatAction::ForkChat { message, .. } if *message == last)));
    rt.update(|s, _| s.chat_column.selected = None);
    press(&mut rt, &format!("chat/row/m{reply}/actions"));
    let actions = format!("chat/row/m{reply}/actions");
    assert!(rt.presented(&format!("{actions}/copy")).is_some(), "a click on the reply moves them there");
    assert!(tree(&rt).contains("Copy message") && tree(&rt).contains("Fork Chat from here"));
    press(&mut rt, &format!("{actions}/copy"));
    assert!(rt.state.markdown.is_copied(&actions), "Copy turns into Copied");
}

#[test]
fn no_reply_offers_actions_while_the_turn_runs() {
    let (rt, _) = runtime_with(|_| {});
    assert!(!tree(&rt).contains("Fork Chat from here"));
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
fn a_chat_that_is_still_read_says_so_after_a_moment() {
    let (mut rt, _) = runtime_with(super::scenes::loading);
    assert!(rt.presented("splash/mark").is_some() && tree(&rt).contains("Loading Chat"));
    rt.update(|s, _| s.chat_column.load_shown = false);
    rt.frame(0.016);
    assert!(rt.presented("splash/mark").is_none(), "a quick read shows no mark");
    rt.frame(0.5);
    rt.frame(0.016);
    assert!(rt.presented("splash/mark").is_some());
}

#[test]
fn a_chat_that_couldnt_be_read_says_why_and_tries_again() {
    let (mut rt, _) = runtime_with(super::scenes::load_failed);
    assert!(tree(&rt).contains("Could not load this Chat: The read took too long."));
    press(&mut rt, "chat/load/retry");
    assert_eq!(rt.state.model.chat.thread.load, super::Load::Loading);
}

#[test]
fn an_image_opens_in_the_lightbox() {
    let (mut rt, _) = runtime_with(|_| {});
    rt.update(|s, _| s.chat_column.preview = Some("fedora-intro.png".into()));
    rt.frame(0.016);
    assert!(rt.presented("chat/lightbox").is_some());
    rt.key(KeyEvent { key: Key::Escape, mods: rune::Mods::default() });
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
    press(&mut rt, "chat/fold/live.f/header");
    assert!(!rt.state.chat_column.open_folds.is_empty());
    let other = rt.state.model.rows.iter().find(|row| row.key != rt.state.model.chat.key).expect("another Chat").key.clone();
    rt.update(|s, _| s.open_chat(&other));
    rt.frame(0.016);
    assert!(rt.state.chat_column.open_folds.is_empty());
    assert_eq!(rt.state.chat_column.chat, other);
}

fn sidebar_mark(rt: &Runtime<State>, key: &str) -> crate::logic::marks::ChatMark {
    let lists = rt.state.sidebar.lists.clone();
    let row = lists.entries.iter().filter_map(|entry| entry.row()).find(|row| row.key == key);
    row.unwrap_or_else(|| panic!("{key} has no sidebar row")).mark
}

#[test]
fn an_answer_sticks_across_chats_and_clears_the_rows_shield() {
    for button in ["deny", "once"] {
        let (mut rt, _) = runtime_with(|_| {});
        let open = rt.state.model.chat.key.clone();
        assert_eq!(sidebar_mark(&rt, &open), crate::logic::marks::ChatMark::Waiting);
        press(&mut rt, &format!("chat/approval/approval-1/{button}"));
        assert_ne!(sidebar_mark(&rt, &open), crate::logic::marks::ChatMark::Waiting, "{button} leaves the shield");
        let other = rt.state.model.rows.iter().find(|row| row.key != open).expect("another Chat").key.clone();
        rt.update(|s, _| s.open_chat(&other));
        rt.frame(0.016);
        rt.update(|s, _| s.open_chat(&open));
        rt.frame(0.016);
        rt.frame(1.0);
        let tree = tree(&rt);
        assert!(!tree.contains("Allow once"), "after {button} the Chat asks again: {tree}");
        assert_ne!(sidebar_mark(&rt, &open), crate::logic::marks::ChatMark::Waiting);
    }
}

#[test]
fn the_rows_are_reachable_by_assistive_tech() {
    let (rt, _) = runtime_with(|_| {});
    let tree = tree(&rt);
    for label in ["Allow once", "Always allow in this Chat", "Deny", "Tool approval", "Resolve conflicts", "Tasks, 4 of 6 done", "Agents, "]
    {
        assert!(tree.contains(label), "{label} is not in the tree");
    }
}

#[test]
fn a_narrow_chat_cuts_a_step_title_at_its_end_not_its_first_word() {
    let title = "chat/fold/live.g/step/live-3/title";
    let wide = runtime_with(|_| {}).0;
    let narrow = runtime_with(crate::workspace::panel::designs::scenes::canvas).0;
    let width = |rt: &Runtime<State>, part: usize| rt.presented(&format!("{title}/{part}")).expect("a title part").0[2];
    assert_eq!(width(&narrow, 0), width(&wide, 0), "\"Run \" keeps its width beside an open panel");
    assert!(width(&narrow, 1) < width(&wide, 1), "the command chip gives way instead");
    let browser = runtime_with(|s| s.toggle_dock(crate::workspace::dock::PanelKind::Browser)).0;
    assert_eq!(width(&browser, 0), width(&wide, 0), "and beside the Browser panel");
}

#[test]
fn a_typed_answer_shows_its_computer_and_project_mentions_as_chips() {
    let (rt, _) = runtime_with(|s| {
        without_run(s);
        s.model.edit_chat(|chat| {
            let thread = &mut chat.thread;
            let mut answer = ChatMessage::text(1, thread.chat_id, Role::User, "On @computer:\"Build Box\".");
            answer.answered = vec![AnsweredQuestion {
                header: "Placement".into(),
                question: "Where should the build run?".into(),
                answers: vec!["On @computer:\"Build Box\" in @project:/srv/ferry-app.".into()],
            }];
            thread.messages = vec![answer];
            let (items, keys) = rows(&thread.messages);
            thread.keys = keys;
            chat.items = items;
        });
    });
    assert_eq!(
        element_text(&rt, "chat/card/m1.a/answer/0").as_deref(),
        Some("On \u{2068}Build Box\u{2069} in \u{2068}ferry-app\u{2069}."),
        "each mention is a chip"
    );
}

#[test]
fn a_document_change_is_a_divider_in_the_transcript() {
    use super::{Card, DividerKind};
    use crate::data::ChatContext;
    use serde_json::json;
    let note = |change: &str, title: &str| ChatContext::Other {
        kind: "documents".into(),
        raw: json!({ "kind": "documents", "change": change, "url": "https://notion.so/a", "title": title }),
    };
    let Some(Card::Divider { kind, text, .. }) = super::dividers::divider(&note("attached", "Spec")) else {
        panic!("a Documents note is a divider");
    };
    assert_eq!((kind, text.as_str()), (DividerKind::Document, "Document attached: Spec"));
    let Some(Card::Divider { text, .. }) = super::dividers::divider(&note("detached", "")) else { panic!() };
    assert_eq!(text, "Document detached: https://notion.so/a");
}

fn two_questions() -> Vec<AgentQuestion> {
    vec![question("q1", &["Silent", "Say so"], false), question("q2", &["Yes", "No"], false)]
}

fn asking_everywhere(s: &mut State) {
    asking(two_questions())(s);
    let (key, run) = (s.model.chat.key.clone(), s.model.chat.thread.run.clone().expect("a run"));
    s.sidebar.data.runs.runs.insert(key, run);
}

#[test]
fn a_pending_questions_choices_come_back_when_its_chat_opens_again() {
    let (mut rt, source) = runtime_with(asking_everywhere);
    press(&mut rt, "chat/question/question-9/q1/Say so");
    assert_eq!(rt.state.chat_column.question_tab, 1);
    let open = rt.state.model.chat.key.clone();
    let other = rt.state.model.rows.iter().find(|row| row.key != open).expect("another Chat").key.clone();
    rt.update(|s, _| s.open_chat(&other));
    rt.frame(0.016);
    assert_eq!(rt.state.chat_column.question_tab, 0, "the other Chat starts on its first tab");
    rt.update(|s, _| {
        s.open_chat(&open);
        asking(two_questions())(s);
    });
    rt.frame(0.016);
    rt.frame(0.016);
    assert_eq!(rt.state.chat_column.question_tab, 1);
    assert!(rt.presented("chat/question/question-9/q2/Yes").is_some());
    press(&mut rt, "chat/question/question-9/q2/No");
    press(&mut rt, "chat/question/question-9/send");
    let answers = answers_sent(&source).expect("answers");
    assert_eq!(answers[0].1, vec![Arc::<str>::from("Say so")], "the pick made before leaving is kept");
}

#[test]
fn a_resolved_question_leaves_no_choices_behind() {
    use crate::workspace::chat::transcript::question_memory::Selection;
    let (mut rt, _) = runtime_with(asking_everywhere);
    press(&mut rt, "chat/question/question-9/q1/Say so");
    let open = rt.state.model.chat.key.clone();
    assert!(rt.state.chat_column.remembered.get(&open, "question-9").is_some());
    rt.update(|s, _| {
        s.model.edit_chat(|chat| chat.thread.run.as_mut().expect("a run").questions.clear());
        s.sidebar.data.runs.runs.clear();
    });
    rt.frame(0.016);
    rt.frame(0.016);
    assert_eq!(rt.state.chat_column.remembered.get(&open, "question-9"), None::<&Selection>);
}

#[test]
fn only_the_thirty_two_newest_selections_are_kept() {
    use crate::workspace::chat::transcript::question_memory::{Remembered, Selection};
    let mut kept = Remembered::default();
    let selection = Selection { page: 1, ..Selection::default() };
    for n in 0..33 {
        kept.save("chat", &format!("q{n}"), Some(selection.clone()));
    }
    assert!(kept.get("chat", "q0").is_none());
    assert!(kept.get("chat", "q32").is_some());
    kept.save("chat", "q1", Some(Selection::default()));
    assert!(kept.get("chat", "q1").is_none(), "page 0 with nothing picked is not kept");
}

fn limited(id: u64, body: &str, notice: Option<&str>) -> crate::data::ChatMessage {
    let mut message = crate::data::ChatMessage::text(id, 1, Role::Assistant, body);
    message.outcome = Some(crate::data::Outcome::Failed);
    message.context = Some(crate::data::ChatContext::Limit {
        provider: crate::data::Provider::Codex,
        account_id: None,
        window: None,
        resets_at: None,
        notice: notice.map(Into::into),
    });
    message
}

#[test]
fn a_reply_the_usage_limit_stopped_shows_its_card_and_not_the_providers_message() {
    let notice = "You've hit your usage limit. Try again at 3:05 PM.";
    let (items, keys) = rows(&[limited(1, notice, Some(notice))]);
    assert_eq!(keys, ["m1.l"], "only the card is left");
    assert!(matches!(&items[0], TranscriptItem::Card(card) if matches!(&**card, Card::Limit { notice: shown, .. } if shown == notice)));
    let (items, keys) = rows(&[limited(2, &format!("Half done\n\n{notice}"), None)]);
    assert_eq!(keys, ["m2", "m2.l"]);
    assert!(matches!(&items[0], TranscriptItem::Assistant(body) if body == "Half done"));
}

#[test]
fn the_limit_card_names_the_providers_reset_and_has_no_copy_or_fork_row() {
    let notice = "You've hit your usage limit. Try again at 3:05 PM.";
    let (mut rt, _) = runtime_with(move |s| {
        s.model.edit_chat(|chat| {
            let id = chat.thread.messages.iter().map(|m| m.id).max().unwrap_or(0) + 1;
            chat.thread.messages.push(limited(id, notice, Some(notice)));
            let (items, keys) = rows(&chat.thread.messages);
            chat.items = items;
            chat.thread.keys = keys;
        });
    });
    rt.frame(0.016);
    let texts: Vec<String> = rt.elements().into_iter().filter_map(|e| e.text).collect();
    assert!(texts.iter().any(|text| text == notice), "the card's detail reads the provider's notice: {texts:?}");
    let last = rt.state.model.chat.thread.messages.last().expect("the limited reply").id;
    assert!(rt.presented(&format!("chat/row/m{last}/actions")).is_none(), "no empty action row under the card");
}

#[test]
fn the_live_thought_line_shows_only_with_expanded_reasoning() {
    let steps = |s: &mut State| {
        s.model.edit_chat(|chat| {
            let run = chat.thread.run.as_mut().expect("a run");
            run.approvals.clear();
            let mut thought = ChatStep {
                id: "t".into(),
                kind: Some(StepKind::Thinking),
                detail: Some("Checking the daemon. Then more.".into()),
                ..ChatStep::default()
            };
            thought.status = StepStatus::Done;
            let call = ChatStep { id: "c".into(), kind: Some(StepKind::Other), status: StepStatus::Running, ..ChatStep::default() };
            run.steps = vec![thought, call];
            run.text = "".into();
        });
    };
    let (rt, _) = runtime_with(steps);
    assert!(rt.presented("chat/run/thought").is_none(), "folded reasoning keeps the line away");
    let (rt, _) = runtime_with(|s| {
        steps(s);
        s.settings.store.expand_reasoning = true;
    });
    assert!(rt.presented("chat/run/thought").is_some());
}
