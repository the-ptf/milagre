use super::*;
use crate::data::{StepKind, StepStatus};
use crate::workspace::chat::transcript::build::{FoldEntry, reply_activity};

fn step(id: &str, offset: usize) -> ChatStep {
    ChatStep { id: id.into(), kind: Some(StepKind::Other), status: StepStatus::Done, offset: Some(offset), ..ChatStep::default() }
}

fn thought(id: &str, offset: usize) -> ChatStep {
    ChatStep { kind: Some(StepKind::Thinking), ..step(id, offset) }
}

fn said(text: &str, offset: usize) -> ChatStep {
    ChatStep { detail: Some(text.into()), ..thought(&format!("t{offset}"), offset) }
}

fn used(id: &str, name: &str, offset: usize) -> ChatStep {
    ChatStep { source_name: Some(name.into()), ..step(id, offset) }
}

const ANSWER: &str = "Rune only adds a window and relies on the Milagre daemon already running on this computer to reach your other machines, so older paired computers work the same as in the Electron app. Some per-feature calls are still refused by an older daemon.";

fn len16(text: &str) -> usize {
    text.encode_utf16().count()
}

#[test]
fn a_finished_reply_keeps_a_long_answer_that_a_short_sign_off_followed() {
    let body = format!("{ANSWER}\n\nDone.");
    let at = len16(ANSWER);
    let steps = [step("a", 0), thought("t", at), used("p", "phase_set", at)];
    let reply = reply_activity(&body, &steps, true);
    assert_eq!(reply.kept, ANSWER);
    assert_eq!(reply.answer, "\n\nDone.");
    assert_eq!(reply.before.1, vec![FoldEntry::Step, FoldEntry::Step, FoldEntry::Step]);
    assert!(reply_activity(&body, &steps, false).kept.is_empty(), "a reply still streaming keeps nothing yet");
    assert_eq!(shown_answer(&reply.kept, &reply.answer), format!("{ANSWER}\n\nDone."));
}

#[test]
fn work_narration_rich_sign_offs_and_similar_lengths_stay_folded() {
    let kept = |body: &str, steps: &[ChatStep]| reply_activity(body, steps, true).kept;
    let at = len16(ANSWER);
    assert_eq!(kept(&format!("{ANSWER}\n\nDone."), &[step("a", at)]), "", "real work came between them");
    let narration = "I'll check the daemon handshake next and then compare the protocol versions on both sides, so the answer covers older computers too, then I'll get back to the sidebar tabs merge and its tests.";
    assert_eq!(kept(&format!("{narration}\n\nDone."), &[thought("t", len16(narration))]), "");
    assert_eq!(kept(&format!("{ANSWER}\n\n## Summary\n- one\n- two"), &[thought("t", at)]), "", "the last text is an answer of its own");
    let long = "Merged and deployed. ".repeat(8);
    assert_eq!(kept(&format!("{ANSWER}\n\n{long}"), &[thought("t", at)]), "", "the sign-off is not much shorter");
    let housekeeping: Vec<ChatStep> = (1..=5).map(|n| used(&format!("p{n}"), "task_update", at)).collect();
    assert_eq!(kept(&format!("{ANSWER}\n\nDone."), &housekeeping), "", "more than four housekeeping calls");
}

#[test]
fn a_card_between_the_answer_and_its_sign_off_counts_as_work() {
    let at = len16(ANSWER);
    let card = |offset: usize| ChatStep { kind: Some(StepKind::Image), ..step("c", offset) };
    let body = format!("{ANSWER}\n\nDone.");
    assert_eq!(reply_activity(&body, &[card(at), thought("t", at)], true).kept, "");
    assert_eq!(reply_activity(&body, &[thought("t", at), card(at + 7)], true).kept, ANSWER);
    let lead = "Opening the page.\n\n";
    let body = format!("{lead}{ANSWER}\n\nDone.");
    let merged = reply_activity(&body, &[card(len16(lead)), used("p", "phase_set", len16(lead) + at)], true);
    assert_eq!(merged.kept.trim(), ANSWER.trim(), "a card before the answer leaves it kept");
    assert_eq!(merged.before.1.iter().filter(|entry| matches!(entry, FoldEntry::Text(_))).count(), 1);
}

#[test]
fn the_live_row_shows_the_latest_thoughts_first_sentence_after_its_last_heading() {
    assert_eq!(live_thought_line(&[step("a", 0)]), "");
    assert_eq!(live_thought_line(&[said("Checking the **daemon**. Then the relay.", 0), step("a", 0)]), "Checking the daemon.");
    assert_eq!(live_thought_line(&[said("Old idea.", 0), said(ANSWER, 1)]), &ANSWER[..=ANSWER.find('.').unwrap()]);
    assert_eq!(live_thought_line(&[said("**Comparing versions**\n\nThe daemon speaks `v3`. More later.", 0)]), "The daemon speaks v3.");
    assert_eq!(live_thought_line(&[said("**Comparing versions**", 0)]), "", "the title already shows a bare heading");
    assert_eq!(live_thought_line(&[said("**Comparing versions**", 0), step("a", 0), step("b", 0)]), "Comparing versions");
    assert_eq!(live_thought_line(&[said("**Old heading**\n\nEarlier sentence.\n\n**New heading**", 0), step("a", 0)]), "New heading");
    assert_eq!(live_thought_line(&[said("- see [the docs](https://x.y) for it", 0)]), "see the docs for it");
}
