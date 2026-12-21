//! The composer's snapshot scenes (`--scene composer-*`): each sets one state on the fixture's open Chat.

use std::path::PathBuf;

use super::bar::MODEL_CHIP;
use super::prompt;
use crate::app::State;
use crate::data::{Provider, QueuedMessage};

fn write(s: &mut State, source: &str) {
    let c = &mut s.composer;
    c.running = false;
    let (edit, known) = c.edit_known();
    prompt::replace_all(edit, source, known);
}

pub fn idle(s: &mut State) {
    s.composer.running = false;
}

pub fn pills(s: &mut State) {
    s.composer.computers.push(crate::logic::prompts::mentions::MentionComputer { name: "atlas".into(), is_self: false, online: false });
    write(s, "Use /tldr on @apps/desktop/app/src/components/PromptComposer.tsx and @Cargo.toml, then try it on @computer:atlas");
}

pub fn menu_at(s: &mut State) {
    write(s, "Compare @src/");
}

pub fn menu_slash(s: &mut State) {
    write(s, "/re");
}

/// `/` before the host has listed the Project's skills: nothing matches yet and the menu says it is loading.
pub fn menu_loading(s: &mut State) {
    let fixture = crate::data::FixtureSource::new();
    fixture.hold_skills(true);
    s.source = std::sync::Arc::new(fixture);
    s.reload_composer();
    write(s, "/tl");
}

pub fn attachments(s: &mut State) {
    s.composer.running = false;
    s.composer_attach(vec![PathBuf::from("/tmp/onboarding-hang.png"), PathBuf::from("/tmp/linux-trace.log")]);
    let (edit, known) = s.composer.edit_known();
    let end = edit.text.len();
    prompt::insert_source(edit, end..end, "The intro freezes here, trace attached", known);
}

/// A side question answered over the composer.
pub fn btw(s: &mut State) {
    s.composer.running = false;
    s.composer_btw_ask("Why does the journal sync stall on cellular?");
}

/// A side question still writing its answer, running a tool.
pub fn btw_running(s: &mut State) {
    btw(s);
    if let Some(state) = s.composer.btw.state.as_mut() {
        state.status = crate::data::SideStatus::Running;
        state.text = "It waits on the sync queue, which only drains on Wi-Fi when".into();
        state.tool = Some("Read SyncWorker.swift".into());
    }
}

pub fn running_queue(s: &mut State) {
    let c = &mut s.composer;
    c.provider = "grok";
    c.model = "grok:grok-4.7";
    c.effort = Some("high");
    c.running = true;
    c.queue_held = false;
    c.queued = ["Then run the Linux smoke again", "And update the onboarding doc"]
        .into_iter()
        .enumerate()
        .map(|(i, body)| QueuedMessage {
            id: format!("scene-{i}").into(),
            body: body.into(),
            files: Vec::new(),
            model: "grok:grok-4.7".into(),
            provider: Provider::Claude,
            queued_at: 0,
            client_message_id: None,
            compaction: false,
        })
        .collect();
    c.edit.clear();
}

fn open_picker(s: &mut State) {
    s.composer.running = false;
    s.surfaces.open(MODEL_CHIP);
    s.picker_load();
}

pub fn picker(s: &mut State) {
    open_picker(s);
    s.composer.picker.active = Some("claude:claude-sonnet-5-5".into());
}

pub fn picker_pi(s: &mut State) {
    open_picker(s);
    s.composer.picker.provider = Some("pi");
}

pub fn picker_favorites(s: &mut State) {
    open_picker(s);
    let pins = ["claude:claude-opus-5-5", "codex:gpt-6-sol", "kiro:kiro:claude-sonnet-5.5"];
    s.composer.picker.pins = pins.map(String::from).to_vec();
    s.composer.picker.favorites = true;
    s.composer.picker.active = Some("codex:gpt-6-sol".into());
}

pub fn picker_pinned(s: &mut State) {
    open_picker(s);
    s.composer.picker.pins = vec!["claude:claude-sonnet-5-5".into()];
}

pub fn picker_search(s: &mut State) {
    open_picker(s);
    s.composer.picker.search = rune::TextEdit::new("sonnet");
}

pub fn picker_notice(s: &mut State) {
    open_picker(s);
    s.composer.picker.provider = Some("antigravity");
    s.composer.picker.cli = Some(super::picker::cli_fixture(&[
        ("antigravity", "outdated", Some("Antigravity needs 1.4.0 or later. Run `agy update` or update it from the Antigravity menu.")),
        ("pi", "missing", None),
    ]));
}

pub fn picker_signed_out(s: &mut State) {
    open_picker(s);
    s.composer.picker.cli = Some(super::picker::cli_fixture(&[("claude", "logged-out", None), ("pi", "missing", None)]));
}

pub fn picker_install(s: &mut State) {
    open_picker(s);
    s.composer.picker.cli = Some(super::picker::cli_fixture(&[("pi", "missing", None)]));
    s.composer.picker.adding = true;
}

pub fn context_card(s: &mut State) {
    s.composer.running = false;
    s.composer.context = Some((172_000.0, 200_000.0));
    s.composer.context_card = true;
}

pub fn pr_pill(s: &mut State) {
    let c = &mut s.composer;
    c.running = false;
    c.context = Some((156_000.0, 200_000.0));
    c.prs = vec![crate::data::PullRequest {
        number: Some(1412),
        title: "Fix onboarding on Linux".into(),
        url: "https://github.com/the-ptf/milagre-ade/pull/1412".into(),
        checks: Some(crate::data::Checks::Failed),
        ..Default::default()
    }];
}

pub fn archived(s: &mut State) {
    s.composer.running = false;
    s.composer.block = Some(super::Block { note: super::ARCHIVED_CHAT_NOTE, restore: true });
}

pub fn question(s: &mut State) {
    use crate::data::{AgentQuestion, QuestionOption, QuestionRequest};
    let option = |label: &str, description: &str| QuestionOption { label: label.into(), description: Some(description.into()) };
    let asked = AgentQuestion {
        id: "fallback".into(),
        header: "Fallback".into(),
        question: "Should the Linux fallback say when it kicks in?".into(),
        options: vec![option("Silent", "Log it at debug only."), option("Say so", "Show a one-line note in the Chat.")],
        multi_select: false,
        allow_other: true,
        secret: false,
    };
    s.model.edit_chat(|chat| {
        let run = chat.thread.run.get_or_insert_with(Default::default);
        run.approvals.clear();
        run.questions = vec![QuestionRequest { request_id: "scene-question".into(), questions: vec![asked], ..QuestionRequest::default() }];
    });
}

pub fn new_chat(s: &mut State) {
    s.composer_open_new_chat();
}

/// `@` open in the New Chat card: the suggestions float over the ledge and its computer selector.
pub fn new_chat_menu(s: &mut State) {
    s.composer_open_new_chat();
    write(s, "Compare @src/");
}

pub fn babysit_waiting(s: &mut State) {
    super::babysit::scene(s, "waiting", false);
}

pub fn babysit_open(s: &mut State) {
    super::babysit::scene(s, "waiting", true);
}

pub fn babysit_question(s: &mut State) {
    super::babysit::scene(s, "needs-you", true);
}

pub fn babysit_approval(s: &mut State) {
    super::babysit::scene(s, "needs-you-approval", true);
}

pub fn babysit_ready(s: &mut State) {
    super::babysit::scene(s, "ready", false);
}

pub fn babysit_asking(s: &mut State) {
    super::babysit::scene(s, "asking", true);
}

pub fn babysit_merged(s: &mut State) {
    super::babysit::scene(s, "merged", true);
}

/// Files hover the Chat: the dashed "Drop to attach" target over the whole card.
pub fn drop_over(s: &mut State) {
    s.composer.drop_over = true;
}

/// Settings › Appearance › Composer is Compact: the empty prompt on one row.
pub fn compact(s: &mut State) {
    s.composer.running = false;
    s.change_appearance(|a| a.composer = "compact".into());
}
