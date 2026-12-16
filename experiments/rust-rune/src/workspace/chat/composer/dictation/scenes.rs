//! Dictation's snapshot scenes (`--scene dictation-*`): the microphone's states on the fixture's open Chat.

use std::sync::Arc;

use rune::TextEdit;

use crate::app::State;
use crate::logic::dictation::{Error, ErrorKind, Phase, Selection};
use crate::platform::speech::take::{Scripted, TakeEvent};

fn draft(s: &mut State, text: &str) {
    s.composer.running = false;
    s.composer.edit = TextEdit::new(text);
}

fn take(s: &mut State, opening: Vec<TakeEvent>) {
    s.dictation.recorder = Arc::new(Scripted { opening, ..Scripted::default() });
    s.dictation_start();
}

pub fn idle(s: &mut State) {
    draft(s, "Look at the composer's microphone");
}

pub fn download(s: &mut State) {
    draft(s, "");
    s.settings.store.dictation_model = "small".into();
    s.dictation.state.phase = Phase::Downloading;
    s.dictation.model = "small";
    s.dictation.received = 72_000_000;
}

pub fn recording(s: &mut State) {
    draft(s, "Before shipping, ");
    take(
        s,
        vec![
            TakeEvent::Recording,
            TakeEvent::Level(0.55),
            TakeEvent::Partial { text: "fix the dictation ring in the composer".into(), settled: 17 },
        ],
    );
}

pub fn transcribing(s: &mut State) {
    recording(s);
    s.dictation_stop();
}

pub fn fixing(s: &mut State) {
    draft(s, "");
    s.settings.store.dictation_fix_up = false;
    s.dictation.recorder = Arc::new(Scripted::fixture());
    s.dictation_start();
    s.dictation_stop();
    let end = s.composer.prompt().len();
    s.dictation.fixing = Some("Claude Haiku");
    s.dictation.provisional = Some(Selection { start: 0, end });
}

pub fn permission(s: &mut State) {
    draft(s, "");
    take(s, vec![TakeEvent::Failed(Error::of(ErrorKind::Permission))]);
}

pub fn failed(s: &mut State) {
    draft(s, "Keep this draft");
    take(s, vec![TakeEvent::Recording, TakeEvent::Failed(Error::failed("The microphone stopped."))]);
}
