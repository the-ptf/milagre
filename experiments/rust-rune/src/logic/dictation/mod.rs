//! Dictation's rules, after `packages/shared/src/voice-dictation.ts` (a take's phases and errors, the meter, writing
//! a take into the draft), `voice-stream.ts` ([`stream`]: segmenting the microphone into phrases and resampling it)
//! and `dictation.mjs` ([`text`]: cleaning Whisper's output, its prompt, spoken symbols and saved spellings).
//!
//! Offsets are UTF-8 byte offsets into the draft (main's are UTF-16), always on a character boundary.

pub mod stream;
mod terms;
pub mod text;

#[cfg(test)]
mod tests;

/// `RECORDING_LIMIT_SECONDS`: a take stops itself after five minutes.
pub const RECORDING_LIMIT_SECONDS: f64 = 300.0;
/// `NOTICE_SECONDS`: how long an error other than the permission one stays over the microphone.
pub const NOTICE_SECONDS: f64 = 3.0;

/// `DictationPhase`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Phase {
    #[default]
    Idle,
    Preparing,
    Downloading,
    Recording,
    Transcribing,
}

/// `DictationErrorKind`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ErrorKind {
    Permission,
    NoSpeech,
    Failed,
    Interrupted,
}

/// `DictationError`: what went wrong and the words the notice shows.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Error {
    pub kind: ErrorKind,
    pub message: String,
}

impl Error {
    /// `ERRORS[kind]`.
    pub fn of(kind: ErrorKind) -> Error {
        let message = match kind {
            ErrorKind::Permission => "Allow the microphone to dictate.",
            ErrorKind::NoSpeech => "I didn't hear you. Try again.",
            ErrorKind::Failed => "Couldn't transcribe that. Try again.",
            ErrorKind::Interrupted => "Dictation stopped when you left Milagre. Nothing was added.",
        };
        Error { kind, message: message.into() }
    }

    /// A failure with its own words, or the generic one when it has none.
    pub fn failed(message: &str) -> Error {
        let message = message.trim();
        if message.is_empty() { Error::of(ErrorKind::Failed) } else { Error { kind: ErrorKind::Failed, message: message.into() } }
    }
}

/// `Dictation`: the phase, and the error a finished take left.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Dictation {
    pub phase: Phase,
    pub error: Option<Error>,
}

/// `DictationAction`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Action {
    Start,
    Download,
    Downloaded,
    Recording,
    Stop,
    Done,
    Fail(Error),
    Dismiss,
}

/// `dictationReducer`: idle > preparing (> downloading > preparing) > recording > transcribing > idle; out-of-order
/// actions are ignored, and `Fail` and `Done` end a take from any phase.
pub fn reduce(state: &Dictation, action: Action) -> Dictation {
    let to = |phase| Dictation { phase, error: None };
    match action {
        Action::Start if state.phase == Phase::Idle => to(Phase::Preparing),
        Action::Download if state.phase == Phase::Preparing => to(Phase::Downloading),
        Action::Downloaded if state.phase == Phase::Downloading => to(Phase::Preparing),
        Action::Recording if state.phase == Phase::Preparing => to(Phase::Recording),
        Action::Stop if state.phase == Phase::Recording => to(Phase::Transcribing),
        Action::Done if state.phase != Phase::Idle => Dictation::default(),
        Action::Fail(error) => Dictation { phase: Phase::Idle, error: Some(error) },
        Action::Dismiss if state.error.is_some() => Dictation { phase: state.phase, error: None },
        _ => state.clone(),
    }
}

const NOISE_FLOOR_DB: f64 = -60.0;

/// `meterLevel`: the input's level in dB (0 is full scale) as 0..1, silent at the -60 dB floor.
pub fn meter_level(decibels: Option<f64>) -> f64 {
    let Some(decibels) = decibels.filter(|db| db.is_finite()) else { return 0.0 };
    if decibels <= NOISE_FLOOR_DB {
        return 0.0;
    }
    if decibels >= 0.0 {
        return 1.0;
    }
    let floor = 10f64.powf(NOISE_FLOOR_DB / 20.0);
    let amplitude = 10f64.powf(decibels / 20.0);
    ((amplitude - floor) / (1.0 - floor)).sqrt()
}

/// A range of the draft, `start..end`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Selection {
    pub start: usize,
    pub end: usize,
}

impl Selection {
    pub fn caret(at: usize) -> Selection {
        Selection { start: at, end: at }
    }
}

/// An edit of the draft: its new value and where the caret goes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Edit {
    pub value: String,
    pub caret: usize,
}

fn floor(text: &str, at: usize) -> usize {
    let mut at = at.min(text.len());
    while !text.is_char_boundary(at) {
        at -= 1;
    }
    at
}

fn clamp(draft: &str, selection: Selection) -> (usize, usize) {
    let start = floor(draft, selection.start);
    (start, floor(draft, selection.end).max(start))
}

fn trim_blanks(text: &str) -> &str {
    text.trim_matches([' ', '\t'])
}

/// `insertDictation`: the draft with `text` at `selection` and the caret after it, a space on each side that needs
/// one. `None` for empty text. Without `keep_breaks` the text is trimmed of every space and line break.
pub fn insert_dictation(draft: &str, selection: Selection, text: &str, keep_breaks: bool) -> Option<Edit> {
    let words = if keep_breaks { trim_blanks(text) } else { text.trim() };
    if words.is_empty() {
        return None;
    }
    let (start, end) = clamp(draft, selection);
    let (before, after) = (&draft[..start], &draft[end..]);
    let no_space_after = |c: char| c.is_whitespace() || "([{".contains(c);
    let no_space_before = |c: char| c.is_whitespace() || ".,;:!?)]}".contains(c);
    let lead = !before.is_empty() && !words.starts_with('\n') && !before.ends_with(no_space_after);
    let trail = !after.is_empty() && !words.ends_with('\n') && !after.starts_with(no_space_before);
    let inserted = format!("{}{words}", if lead { " " } else { "" });
    let caret = start + inserted.len();
    Some(Edit { value: format!("{before}{inserted}{}{after}", if trail { " " } else { "" }), caret })
}

/// `DictationTake`: a take's words inside the draft. `start..end` holds them with the joining space; `settled` is
/// where the part the recognizer may still rewrite begins (`end` when nothing is provisional).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Take {
    pub base: String,
    pub anchor: Selection,
    pub produced: String,
    pub start: usize,
    pub end: usize,
    pub settled: usize,
}

/// A take rewritten into the draft: the take, the draft and the caret.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Written {
    pub take: Take,
    pub value: String,
    pub caret: usize,
}

/// `startTake`.
pub fn start_take(draft: &str, selection: Selection) -> Take {
    let (start, end) = clamp(draft, selection);
    Take { base: draft.into(), anchor: Selection { start, end }, produced: draft.into(), start, end, settled: end }
}

/// `writeTake`: the draft with the take's words rewritten from the latest partial `text`, of which `settled` bytes
/// can no longer change. `None` when there is nothing to write and nothing written yet.
pub fn write_take(take: &Take, draft: &str, text: &str, settled: usize) -> Option<Written> {
    let (start, end) = clamp(draft, Selection { start: take.start, end: take.end });
    let words = trim_blanks(text);
    if words.is_empty() {
        if start == end {
            return None;
        }
        let value = format!("{}{}", &draft[..start], &draft[end..]);
        let take = Take { produced: value.clone(), start, end: start, settled: start, ..take.clone() };
        return Some(Written { take, value, caret: start });
    }
    let edit = insert_dictation(draft, Selection { start, end }, words, true)?;
    let from = edit.caret - words.len();
    let stable = from + floor(words, settled.min(words.len()));
    let take = Take { produced: edit.value.clone(), start, end: edit.caret, settled: stable, ..take.clone() };
    Some(Written { take, value: edit.value, caret: edit.caret })
}

/// `revertTake`: the draft without the take's words. Untouched since, it goes back to what the take started from,
/// selection included; edited since, only the dictated run goes.
pub fn revert_take(take: &Take, draft: &str) -> (String, Selection) {
    if draft == take.produced {
        return (take.base.clone(), take.anchor);
    }
    let (start, end) = clamp(draft, Selection { start: take.start, end: take.end });
    (format!("{}{}", &draft[..start], &draft[end..]), Selection::caret(start))
}

/// `correctTake`: the draft with a finished take's words replaced by the fix-up's, or `None` when the draft changed
/// since the take wrote it or the correction says the same words.
pub fn correct_take(take: &Take, draft: &str, fixed: &str) -> Option<Written> {
    if draft != take.produced {
        return None;
    }
    let words = trim_blanks(fixed);
    let current = draft.get(take.start..take.end).map(str::trim).unwrap_or_default();
    if words.is_empty() || words == current {
        return None;
    }
    write_take(take, draft, words, words.len())
}

/// `takeRange`.
pub fn take_range(take: &Take) -> Selection {
    Selection { start: take.start, end: take.end }
}

/// `provisionalRange`: the part of the draft the recognizer may still rewrite, or `None` once every word settled.
pub fn provisional_range(take: Option<&Take>) -> Option<Selection> {
    take.filter(|take| take.settled < take.end).map(|take| Selection { start: take.settled, end: take.end })
}

/// `DICTATION_SHORTCUT_MODES`' values: hold to talk, or press to start and again to stop.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ShortcutMode {
    Hold,
    Toggle,
}

impl ShortcutMode {
    /// `dictationShortcutMode`.
    pub fn parse(value: &str) -> ShortcutMode {
        if value == "toggle" { ShortcutMode::Toggle } else { ShortcutMode::Hold }
    }
}
