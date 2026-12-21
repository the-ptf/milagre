//! Dictation in the composer (`useDictation.ts`, `use-dictation-take.ts`): a take starts at the prompt's selection,
//! downloads the speech model first when it isn't on this computer, records until Stop, the shortcut or five minutes,
//! and writes its words into the draft as they come, the part the recognizer may still rewrite drawn provisional.
//! After Stop the words are formatted with the Project's names and saved spellings, then the fix-up pass may rewrite
//! them until the user edits the draft. A failed take leaves the draft as it was and says why over the microphone.
//!
//! The take records off the UI thread through a [`Recorder`] (the microphone and the speech host when live,
//! [`Scripted`] on the fixture); the speech models and the daemon's names go through
//! [`State::settings_request`]: `app:dictation-*` on this computer, `dictation:context` and `dictation:polish` on the
//! Chat's.

pub mod scenes;
pub mod shortcut;
pub mod view;

#[cfg(test)]
mod tests;

use std::sync::Arc;

use rune::Tx;
use serde_json::{Value, json};

use super::{SendAction, prompt};
use crate::app::State;
use crate::data::{ChatId, LOCAL};
use crate::logic::dictation::text::{
    Correction, composer_terms, dictation_language, fix_up_model_name, format_dictation, snap_terms, take_vocabulary, whisper_language,
    whisper_prompt,
};
use crate::logic::dictation::{
    Action, Dictation, Error, ErrorKind, NOTICE_SECONDS, Phase, RECORDING_LIMIT_SECONDS, Selection, Take as DraftTake, Written,
    correct_take, provisional_range, reduce, revert_take, start_take, take_range, write_take,
};
use crate::logic::identity::scopes::unqualify_key;
use crate::platform::speech::take::{Recorder, Scripted, Take, TakeEvent, TakeOptions};
use crate::settings::voice::speech_model;

/// What System Settings' Open Settings opens: macOS's Microphone privacy page.
pub const MICROPHONE_SETTINGS: &str = "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone";
/// How often the composer reads the model download's progress.
const PROGRESS_EVERY: f64 = 0.25;

/// Where a take's words go and whom the daemon asks about them: the composer it started in, the Chat's computer,
/// folder, scope and id, and its provider.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Target {
    pub composer: String,
    pub computer: String,
    pub cwd: String,
    pub scope: Option<String>,
    pub chat_id: Option<ChatId>,
    pub provider: &'static str,
}

impl Target {
    fn request(&self) -> Value {
        json!({ "cwd": self.cwd, "scope": self.scope, "chatId": self.chat_id })
    }
}

/// `recognitionVocabulary`: the draft's names first, then once the daemon answers its saved spellings and the
/// Project's names.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Vocabulary {
    pub focused: Vec<String>,
    pub corrections: Vec<Correction>,
    pub terms: Vec<String>,
    pub symbols: bool,
}

impl Vocabulary {
    fn new(focused: Vec<String>, symbols: bool) -> Vocabulary {
        Vocabulary { terms: focused.clone(), focused, corrections: Vec::new(), symbols }
    }

    fn learn(&mut self, answer: &Value) {
        let corrections = answer.get("corrections").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
        self.corrections = corrections
            .iter()
            .filter_map(|c| Some(Correction { heard: c.get("heard")?.as_str()?.into(), spelling: c.get("spelling")?.as_str()?.into() }))
            .collect();
        let terms = answer.get("terms").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
        let terms: Vec<String> = terms.iter().filter_map(|term| term.as_str().map(str::to_owned)).collect();
        self.terms = take_vocabulary(&self.focused, &self.corrections, &terms);
    }

    /// The words while recording: the Project's names snapped in until saved spellings are known.
    pub fn preview(&self, text: &str) -> String {
        if self.corrections.is_empty() { snap_terms(text, &self.terms) } else { text.to_owned() }
    }

    pub fn format(&self, text: &str) -> String {
        format_dictation(text, &self.corrections, self.symbols, &self.terms)
    }
}

/// The fix-up pass that may still rewrite a finished take.
#[derive(Clone, Debug, PartialEq)]
struct Correcting {
    id: u64,
    take: DraftTake,
    raw: String,
    vocabulary: Vocabulary,
}

/// The dictation shortcut held down in Hold mode: its key and the modifiers held with it.
#[derive(Clone, Debug, PartialEq)]
pub struct Held {
    pub key: rune::Key,
    pub mods: rune::Mods,
}

/// The composer's dictation.
pub struct DictationState {
    pub state: Dictation,
    pub recorder: Arc<dyn Recorder>,
    take: Option<Box<dyn Take>>,
    /// The take's words in the draft, by prompt offset.
    pub draft: Option<DraftTake>,
    /// The part of the draft drawn provisional, by prompt offset.
    pub provisional: Option<Selection>,
    /// The microphone's level, 0..1, while recording.
    pub level: f64,
    /// The speech model's bytes so far while it downloads.
    pub received: u64,
    pub target: Option<Target>,
    pub vocabulary: Vocabulary,
    language: &'static str,
    model: &'static str,
    counter: u64,
    /// The shortcut was let go before the take started recording: stop as soon as it does.
    pub finish_when_recording: bool,
    /// The fix-up model's name while it may still rewrite the last take.
    pub fixing: Option<&'static str>,
    correcting: Option<Correcting>,
    corrections: u64,
    pub held: Option<Held>,
    /// The shortcut's key while it is down, so its repeats do nothing.
    pub down: Option<rune::Key>,
}

impl Default for DictationState {
    fn default() -> Self {
        DictationState {
            state: Dictation::default(),
            recorder: Arc::new(Scripted::fixture()),
            take: None,
            draft: None,
            provisional: None,
            level: 0.0,
            received: 0,
            target: None,
            vocabulary: Vocabulary::default(),
            language: "auto",
            model: "",
            counter: 0,
            finish_when_recording: false,
            fixing: None,
            correcting: None,
            corrections: 0,
            held: None,
            down: None,
        }
    }
}

impl DictationState {
    pub fn phase(&self) -> Phase {
        self.state.phase
    }

    /// A take is under way (`dictating`).
    pub fn dictating(&self) -> bool {
        self.state.phase != Phase::Idle
    }

    /// The download's progress, 0..1, while the speech model downloads.
    pub fn download(&self) -> Option<(u64, u64)> {
        (self.state.phase == Phase::Downloading).then(|| (self.received, speech_model(self.model).size))
    }

    fn live(&self, id: u64) -> bool {
        self.counter == id
    }

    fn abandon(&mut self) {
        self.counter += 1;
        if let Some(mut take) = self.take.take() {
            take.cancel();
        }
        self.level = 0.0;
    }
}

impl State {
    /// The speech model's download as every microphone shows it: this take's, or one Settings started
    /// (`models[model.id]?.received`), whose ring cancels it.
    pub fn dictation_download(&self) -> Option<(u64, u64)> {
        self.dictation.download().or_else(|| {
            let model = speech_model(&self.settings.store.dictation_model);
            let received = self.settings.pages.voice.state(model.id)?.received?;
            Some((received, model.size))
        })
    }

    /// The composer the microphone belongs to, by Chat key, or `new` for the new-Chat tray.
    fn dictation_composer(&self) -> Option<String> {
        let c = &self.composer;
        if c.new_chat.is_some() {
            return Some("new".into());
        }
        c.chat.as_ref().map(|chat| chat.key.clone())
    }

    /// Where a take started now would go.
    fn dictation_target(&self) -> Option<Target> {
        let c = &self.composer;
        let composer = self.dictation_composer()?;
        if let Some(tray) = &c.new_chat {
            let project = tray.chosen()?;
            return Some(Target {
                composer,
                computer: project.computer.to_string(),
                cwd: project.path.to_string(),
                scope: Some(project.path.to_string()),
                chat_id: None,
                provider: c.provider,
            });
        }
        let chat = c.chat.as_ref()?;
        let scope = unqualify_key(&chat.scope.0);
        let state = super::ready_now(self.source.read_state(chat.scope.clone())).and_then(Result::ok).map(|read| read.state);
        let worktree = state.as_ref().and_then(|state| state.worktree_of(state.chat(chat.id)?).map(|worktree| worktree.path.to_string()));
        Some(Target {
            composer,
            computer: chat.scope.computer().to_owned(),
            cwd: worktree.unwrap_or_else(|| scope.clone()),
            scope: Some(scope),
            chat_id: Some(chat.id),
            provider: c.provider,
        })
    }

    /// Whether the microphone shows: dictation is on and a composer takes a prompt.
    pub fn dictation_shown(&self) -> bool {
        self.settings.store.dictation_enabled
            && self.dictation_composer().is_some()
            && crate::workspace::chat::transcript::question::asking(self).is_none()
    }

    /// The microphone, or the shortcut: starts a take at the prompt's selection.
    pub fn dictation_start(&mut self) {
        if !self.settings.store.dictation_enabled || self.dictation.dictating() {
            return;
        }
        let Some(target) = self.dictation_target() else { return };
        self.dictation.finish_when_recording = false;
        self.dictation_end_correction();
        let source = self.composer.prompt();
        let (from, to) = self.composer.edit.range();
        let selection =
            Selection { start: prompt::source_offset(&self.composer.edit, from), end: prompt::source_offset(&self.composer.edit, to) };
        let quotes: Vec<String> = self.composer.quotes.iter().map(|quote| quote.text.clone()).collect();
        let attachments: Vec<String> = self.composer.attachments.iter().map(|file| file.name.to_string()).collect();
        let selected = source.get(selection.start..selection.end).unwrap_or_default();
        let focused = composer_terms(&source, selected, &attachments, &quotes);
        let store = &self.settings.store;
        let model = speech_model(&store.dictation_model);
        let d = &mut self.dictation;
        d.draft = Some(start_take(&source, selection));
        d.provisional = None;
        d.state = reduce(&d.state, Action::Start);
        d.vocabulary = Vocabulary::new(focused, store.dictation_symbols);
        d.language = whisper_language(dictation_language(&store.dictation_language), model.english);
        d.model = model.id;
        d.target = Some(target);
        d.received = 0;
        d.counter += 1;
        let id = d.counter;
        self.settings_request("dictation/status", LOCAL, "app:dictation-status", json!([]), move |s, answer| {
            s.dictation_status(id, answer)
        });
    }

    fn dictation_status(&mut self, id: u64, answer: anyhow::Result<Value>) {
        if !self.dictation.live(id) {
            return;
        }
        let Ok(answer) = answer else { return self.dictation_fail(Error::of(ErrorKind::Failed)) };
        let model = self.dictation.model;
        let list = answer.as_array().map(Vec::as_slice).unwrap_or_default();
        let ready = list
            .iter()
            .any(|state| state.get("id").and_then(Value::as_str) == Some(model) && state.get("ready") == Some(&Value::Bool(true)));
        if ready {
            return self.dictation_begin(id);
        }
        self.dictation.state = reduce(&self.dictation.state, Action::Download);
        self.timers.every("dictation/progress", PROGRESS_EVERY, dictation_progress);
        self.settings_request("dictation/download", LOCAL, "app:dictation-download", json!([model]), move |s, answer| {
            s.dictation_downloaded(id, answer)
        });
    }

    fn dictation_downloaded(&mut self, id: u64, answer: anyhow::Result<Value>) {
        self.timers.cancel("dictation/progress");
        if !self.dictation.live(id) {
            return;
        }
        if let Err(error) = answer {
            return self.dictation_fail(Error::failed(&error.to_string()));
        }
        if self.dictation.finish_when_recording {
            return self.dictation_discard();
        }
        self.dictation.state = reduce(&self.dictation.state, Action::Downloaded);
        self.dictation_begin(id);
    }

    fn dictation_begin(&mut self, id: u64) {
        let d = &mut self.dictation;
        let Some(target) = d.target.clone() else { return };
        let options =
            TakeOptions { model: d.model.into(), language: d.language.into(), prompt: whisper_prompt(&d.vocabulary.terms, d.language) };
        d.take = Some(d.recorder.start(options));
        let request = target.request();
        self.settings_request("dictation/context", &target.computer, "dictation:context", json!([request]), move |s, answer| {
            let d = &mut s.dictation;
            if !d.live(id) {
                return;
            }
            if let Ok(answer) = answer {
                d.vocabulary.learn(&answer);
            }
            let prompt = whisper_prompt(&d.vocabulary.terms, d.language);
            if let Some(take) = d.take.as_mut() {
                take.set_prompt(prompt);
            }
        });
        self.dictation_poll();
    }

    /// Drains the take's events: the app's poll, after the take's thread woke the window.
    pub fn dictation_poll(&mut self) -> bool {
        if !self.settings.store.dictation_enabled && self.dictation.dictating() {
            self.dictation_discard();
            return true;
        }
        if self.dictation.take.is_none() {
            return false;
        }
        let events = self.dictation.take.as_mut().map(|take| take.events()).unwrap_or_default();
        let changed = !events.is_empty();
        for event in events {
            if self.dictation.take.is_none() {
                break;
            }
            self.dictation_event(event);
        }
        changed
    }

    fn dictation_event(&mut self, event: TakeEvent) {
        match event {
            TakeEvent::Recording => {
                self.dictation.state = reduce(&self.dictation.state, Action::Recording);
                self.timers.after("dictation/limit", RECORDING_LIMIT_SECONDS, State::dictation_stop);
                if std::mem::take(&mut self.dictation.finish_when_recording) {
                    self.dictation_stop();
                }
            }
            TakeEvent::Level(level) => self.dictation.level = level,
            TakeEvent::Partial { text, settled } => {
                let vocabulary = &self.dictation.vocabulary;
                let mut at = settled.min(text.len());
                while !text.is_char_boundary(at) {
                    at -= 1;
                }
                let head = vocabulary.preview(&text[..at]);
                let words = format!("{head}{}", vocabulary.preview(&text[at..]));
                if let Some(written) = self.dictation_write(&words, head.len()) {
                    self.dictation.provisional = provisional_range(Some(&written.take));
                }
            }
            TakeEvent::Done(text) if text.trim().is_empty() => self.dictation_fail(Error::of(ErrorKind::NoSpeech)),
            TakeEvent::Done(text) => {
                self.dictation.take = None;
                self.dictation.level = 0.0;
                self.dictation.state = reduce(&self.dictation.state, Action::Done);
                self.dictation_deliver(text);
            }
            TakeEvent::Failed(error) => self.dictation_fail(error),
        }
    }

    /// Writes `text` as the take's words, `settled` bytes of it final, into the draft.
    fn dictation_write(&mut self, text: &str, settled: usize) -> Option<Written> {
        let take = self.dictation.draft.as_ref()?;
        let written = write_take(take, &self.composer.prompt(), text, settled)?;
        self.dictation.draft = Some(written.take.clone());
        self.dictation_set_draft(&written.value, written.caret, None);
        Some(written)
    }

    /// Puts `value` in the prompt with the caret (or the selection from `caret` to `end`) at prompt offsets.
    fn dictation_set_draft(&mut self, value: &str, caret: usize, end: Option<usize>) {
        let c = &mut self.composer;
        let (edit, known) = c.edit_known();
        prompt::replace_all(edit, value, known);
        let start = prompt::edit_offset(value, caret, known);
        match end {
            Some(end) => edit.set_selection(start, prompt::edit_offset(value, end, known)),
            None => edit.set_caret(start),
        }
        self.composer_changed();
    }

    /// The finished take's words: written in, then corrected by the fix-up pass or sent, as Settings say.
    fn dictation_deliver(&mut self, text: String) {
        let d = &mut self.dictation;
        let vocabulary = d.vocabulary.clone();
        let formatted = vocabulary.format(&text);
        if d.draft.is_none() {
            let selection = Selection::caret(self.composer.prompt().len());
            self.dictation.draft = Some(start_take(&self.composer.prompt(), selection));
        }
        let written = self.dictation_write(&formatted, formatted.len());
        self.dictation.draft = None;
        let store = &self.settings.store;
        let send_after = store.dictation_action == "send";
        let (fix_up, fix_model) = (store.dictation_fix_up, store.dictation_fix_model.clone());
        let Some(written) = written.filter(|_| fix_up) else {
            self.dictation.provisional = None;
            if send_after && self.dictation.correcting.is_none() {
                self.dictation_send_after(&self.composer.prompt());
            }
            return;
        };
        let target = self.dictation.target.clone().unwrap_or_default();
        let d = &mut self.dictation;
        d.corrections += 1;
        let id = d.corrections;
        d.provisional = Some(take_range(&written.take));
        d.fixing = Some(fix_up_model_name(&fix_model, target.provider));
        d.correcting = Some(Correcting { id, take: written.take, raw: text.clone(), vocabulary });
        let request = json!([{
            "cwd": target.cwd,
            "text": text,
            "provider": target.provider,
            "model": fix_model,
            "scope": target.scope,
            "chatId": target.chat_id,
        }]);
        self.settings_request(format!("dictation/polish/{id}"), &target.computer, "dictation:polish", request, move |s, answer| {
            s.dictation_polished(id, answer, send_after)
        });
    }

    fn dictation_polished(&mut self, id: u64, answer: anyhow::Result<Value>, send_after: bool) {
        let Some(pending) = self.dictation.correcting.clone().filter(|pending| pending.id == id) else { return };
        self.dictation_end_correction();
        let polished = answer.ok().and_then(|answer| answer.get("text").and_then(Value::as_str).map(str::to_owned));
        let fixed = pending.vocabulary.format(polished.as_deref().filter(|text| !text.is_empty()).unwrap_or(&pending.raw));
        let corrected = correct_take(&pending.take, &self.composer.prompt(), &fixed);
        if let Some(corrected) = &corrected {
            self.dictation_set_draft(&corrected.value, corrected.caret, None);
        }
        if send_after {
            let value = corrected.map_or(pending.take.produced, |corrected| corrected.value);
            self.dictation_send_after(&value);
        }
    }

    /// Settings › Voice › After dictating › Send: the draft goes as Enter would send it, if it is still the take's.
    fn dictation_send_after(&mut self, value: &str) {
        if self.composer.prompt() != value || self.dictation_composer() != self.dictation.target.as_ref().map(|t| t.composer.clone()) {
            return;
        }
        let action = self.composer.send_state().enter();
        if action != SendAction::Nothing {
            self.composer_send(action);
        }
    }

    /// The draft changed: a fix-up that would overwrite the user's edit is dropped.
    pub fn dictation_draft_changed(&mut self) {
        let changed = self.dictation.correcting.as_ref().is_some_and(|pending| self.composer.prompt() != pending.take.produced);
        if changed {
            self.dictation_end_correction();
        }
    }

    fn dictation_end_correction(&mut self) {
        let d = &mut self.dictation;
        d.correcting = None;
        d.fixing = None;
        if d.draft.is_none() {
            d.provisional = None;
        }
    }

    /// The Stop button, the shortcut or the five-minute limit: the words heard so far are recognized.
    pub fn dictation_stop(&mut self) {
        if self.dictation.phase() != Phase::Recording {
            return;
        }
        self.dictation.state = reduce(&self.dictation.state, Action::Stop);
        self.dictation.level = 0.0;
        self.timers.cancel("dictation/limit");
        if let Some(take) = self.dictation.take.as_mut() {
            take.stop();
        }
        self.dictation_poll();
    }

    /// The shortcut let go or pressed again: stop, or stop as soon as recording starts.
    pub fn dictation_finish(&mut self) {
        if self.dictation.phase() == Phase::Recording {
            self.dictation_stop();
        } else if self.dictation.dictating() {
            self.dictation.finish_when_recording = true;
        }
    }

    /// Discard: the take, or the download it waits on, stops and the draft goes back to how it was.
    pub fn dictation_discard(&mut self) {
        if self.dictation_download().is_some() {
            let model = speech_model(&self.settings.store.dictation_model).id;
            self.settings_request("dictation/cancel", LOCAL, "app:dictation-cancel", json!([model]), |s, _| {
                crate::settings::voice::load(s)
            });
        }
        self.timers.cancel("dictation/progress");
        self.timers.cancel("dictation/limit");
        self.dictation.abandon();
        self.dictation.finish_when_recording = false;
        self.dictation.state = reduce(&self.dictation.state, Action::Done);
        self.dictation_revert();
    }

    fn dictation_revert(&mut self) {
        self.dictation.provisional = None;
        let Some(take) = self.dictation.draft.take() else { return };
        let (value, selection) = revert_take(&take, &self.composer.prompt());
        self.dictation_set_draft(&value, selection.start, Some(selection.end));
    }

    fn dictation_fail(&mut self, error: Error) {
        self.timers.cancel("dictation/progress");
        self.timers.cancel("dictation/limit");
        self.dictation.abandon();
        let notice = error.kind != ErrorKind::Permission;
        self.dictation.state = reduce(&self.dictation.state, Action::Fail(error));
        self.dictation_revert();
        if notice {
            self.timers.after("dictation/notice", NOTICE_SECONDS, State::dictation_dismiss);
        } else {
            self.timers.cancel("dictation/notice");
        }
    }

    pub fn dictation_dismiss(&mut self) {
        self.dictation.state = reduce(&self.dictation.state, Action::Dismiss);
    }

    /// The permission notice's Open Settings: macOS's Microphone privacy page.
    pub fn dictation_open_settings(&mut self, tx: &mut Tx) {
        self.dictation_dismiss();
        let _ = tx.open_url(MICROPHONE_SETTINGS);
    }

    /// Another Chat opened in the composer: its take ends where it is, without a notice.
    pub fn dictation_composer_changed(&mut self) {
        let composer = self.dictation_composer();
        let d = &mut self.dictation;
        if d.target.as_ref().is_none_or(|target| Some(&target.composer) == composer.as_ref()) {
            return;
        }
        self.timers.cancel("dictation/progress");
        self.timers.cancel("dictation/limit");
        let d = &mut self.dictation;
        d.abandon();
        d.state = Dictation::default();
        d.draft = None;
        d.target = None;
        self.dictation_end_correction();
    }
}

/// Reads how far the speech model's download got.
fn dictation_progress(s: &mut State) -> bool {
    if s.dictation.phase() != Phase::Downloading {
        return false;
    }
    let model = s.dictation.model;
    s.settings_request("dictation/progress", LOCAL, "app:dictation-status", json!([]), move |s, answer| {
        let list = answer.ok().and_then(|answer| answer.as_array().cloned()).unwrap_or_default();
        let state = list.iter().find(|state| state.get("id").and_then(Value::as_str) == Some(model));
        if let Some(received) = state.and_then(|state| state.get("received")).and_then(Value::as_u64) {
            s.dictation.received = received;
        }
    });
    true
}

/// The app's poll: the take's events since the last frame.
pub fn poll(s: &mut State, _clock: f64, _tx: &mut Tx) -> bool {
    s.dictation_poll()
}
