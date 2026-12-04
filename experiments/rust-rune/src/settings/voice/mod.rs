//! Settings › Voice (`settings/VoiceSettings.tsx`, `SpeechModelChoice.tsx`): dictation on or off, its shortcut and
//! how the shortcut works, what a finished take does, spoken symbols and the AI fix-up, the speech model and its
//! language. Every choice saves at once through [`State::settings_change`]; the speech models' download states come
//! from this computer (`app:dictation-*`).

pub mod cards;
pub mod models;
#[cfg(test)]
mod tests;

use rune::{El, col, row, text};
use serde_json::{Value, json};

use super::nav::Section;
use super::rows::{Opt, check, choice_group, lit, row_key, select_opts, setting};
use crate::app::State;
use crate::data::LOCAL;
use crate::logic::keybindings::key_label_for;
use crate::logic::keybindings::rules::primary_key_for;
use crate::theme::Look;
use crate::theme::elevation::{shadow_btn, with_shadows};
use crate::theme::metrics::{CONTROL_MD, RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, SEMIBOLD, TEXT_13, TEXT_14, weight};
use crate::ui::button::DISABLED_OPACITY;
use crate::ui::overlay::Layer;
use crate::{icons, icons::IconSize};
use cards::Choice;

/// A speech model this computer can transcribe with (`SPEECH_MODELS.desktop`).
#[derive(Debug)]
pub struct SpeechModel {
    pub id: &'static str,
    pub name: &'static str,
    pub purpose: &'static str,
    pub size: u64,
    pub english: bool,
    pub accuracy: u8,
    pub speed: u8,
}

pub const SPEECH_MODELS: [SpeechModel; 5] = [
    SpeechModel {
        id: "large-v3-turbo",
        name: "Whisper Large v3 Turbo",
        purpose: "Best, any language",
        size: 574_041_195,
        english: false,
        accuracy: 3,
        speed: 2,
    },
    SpeechModel {
        id: "medium-en",
        name: "Whisper Medium.en",
        purpose: "Best for English",
        size: 539_225_533,
        english: true,
        accuracy: 3,
        speed: 2,
    },
    SpeechModel {
        id: "parakeet-v3",
        name: "Parakeet TDT 0.6B v3",
        purpose: "Fastest, English and European languages",
        size: 670_576_784,
        english: false,
        accuracy: 2,
        speed: 3,
    },
    SpeechModel {
        id: "small",
        name: "Whisper Small",
        purpose: "Balanced, any language",
        size: 190_085_487,
        english: false,
        accuracy: 2,
        speed: 3,
    },
    SpeechModel {
        id: "base",
        name: "Whisper Base",
        purpose: "Fastest, any language",
        size: 59_707_625,
        english: false,
        accuracy: 1,
        speed: 3,
    },
];

/// The model `id` names, or the first (`speechModelFor`).
pub fn speech_model(id: &str) -> &'static SpeechModel {
    SPEECH_MODELS.iter().find(|model| model.id == id).unwrap_or(&SPEECH_MODELS[0])
}

/// `DICTATION_SHORTCUT_MODES`.
pub const SHORTCUT_MODES: [Choice; 2] = [
    Choice { id: "hold", label: "Hold to talk", description: "Talk while you hold the shortcut. Letting go finishes the take." },
    Choice {
        id: "toggle",
        label: "Press to start, press to stop",
        description: "Press once to talk, again to finish. Escape discards the take.",
    },
];

/// `DICTATION_ACTION_OPTIONS`.
pub const ACTIONS: [Choice; 2] = [
    Choice { id: "paste", label: "Paste text", description: "Edit, then send." },
    Choice { id: "send", label: "Send now", description: "No review step." },
];

/// `DICTATION_FIX_MODELS`: value and label.
pub const FIX_MODELS: [(&str, &str); 5] = [
    ("auto", "Automatic"),
    ("claude", "Claude Haiku 4.5"),
    ("codex", "Codex · GPT-6 Luna"),
    ("antigravity", "Antigravity · Gemini 3.8 Flash"),
    ("kiro", "Kiro · Claude Haiku 4.5"),
];

/// `DICTATION_LANGUAGES`: code and name.
pub const LANGUAGES: [(&str, &str); 30] = [
    ("auto", "Detect automatically (experimental)"),
    ("en", "English"),
    ("pt", "Portuguese"),
    ("es", "Spanish"),
    ("fr", "French"),
    ("de", "German"),
    ("it", "Italian"),
    ("nl", "Dutch"),
    ("sv", "Swedish"),
    ("da", "Danish"),
    ("no", "Norwegian"),
    ("fi", "Finnish"),
    ("pl", "Polish"),
    ("cs", "Czech"),
    ("ro", "Romanian"),
    ("hu", "Hungarian"),
    ("el", "Greek"),
    ("tr", "Turkish"),
    ("ru", "Russian"),
    ("uk", "Ukrainian"),
    ("ar", "Arabic"),
    ("he", "Hebrew"),
    ("hi", "Hindi"),
    ("id", "Indonesian"),
    ("ms", "Malay"),
    ("th", "Thai"),
    ("vi", "Vietnamese"),
    ("ja", "Japanese"),
    ("ko", "Korean"),
    ("zh", "Chinese"),
];

/// The dictation command's default key while the keybinding catalog lacks it (`dictation.toggle` in main).
pub const DEFAULT_DICTATION_KEY: &str = "alt+space";

pub const ENABLE: &str = "Enable dictation";
pub const ENABLE_HINT: &str = "Show the microphone and enable the dictation shortcut on this device.";
pub const SHORTCUT_HINT: &str = "Starts dictation in the composer from anywhere in the Chat. Change the keys in Keybindings.";
pub const FN_HINT: &str = " macOS acts on fn too: in System Settings › Keyboard, set Press fn key to Do Nothing.";
pub const SYMBOLS_HINT: &str = "Say \"backtick npm test backtick\" for inline code or \"insert newline\" for a line break.";
pub const FIX_UP_HINT: &str = "After you stop, a small model corrects misheard file, code and provider names using this Chat. Your words show at once and update a few seconds later, unless you edit them first.";
pub const FIX_MODEL_HINT: &str = "Runs on the computer the Chat is on, with its signed-in agents.";
pub const MODELS_HINT: &str = "Transcribes on this computer. Picking a model downloads it once.";
pub const LANGUAGE_HINT: &str = "Automatic detection is experimental and supports different languages in the same recording. Pick one language if detection guesses wrong.";

/// One speech model's download state on this computer (`DictationModelState`).
#[derive(Clone, Debug, PartialEq)]
pub struct ModelState {
    pub id: String,
    pub ready: bool,
    pub size: u64,
    pub received: Option<u64>,
}

/// What the page shows, read when it opens: each speech model's download state, empty when this computer can't say.
#[derive(Clone, Debug, Default)]
pub struct Model {
    pub states: Vec<ModelState>,
}

impl Model {
    pub fn state(&self, id: &str) -> Option<&ModelState> {
        self.states.iter().find(|state| state.id == id)
    }
}

fn parse_states(answer: &Value) -> Vec<ModelState> {
    let list = answer.as_array().map(Vec::as_slice).unwrap_or_default();
    list.iter()
        .filter_map(|state| {
            Some(ModelState {
                id: state.get("id")?.as_str()?.to_string(),
                ready: state.get("ready").and_then(Value::as_bool) == Some(true),
                size: state.get("size").and_then(Value::as_u64).unwrap_or_default(),
                received: state.get("received").and_then(Value::as_u64),
            })
        })
        .collect()
}

/// How often the page reads a running download's progress.
const PROGRESS_EVERY: f64 = 0.25;

/// Reads the speech models' download states. Main ignores a failed read, and so does this: every model then offers
/// Download.
pub fn load(s: &mut State) {
    s.settings_request("voice/status", LOCAL, "app:dictation-status", json!([]), |s, answer| {
        s.settings.pages.voice = Model { states: answer.map(|answer| parse_states(&answer)).unwrap_or_default() };
        if s.settings.open && s.settings.pages.voice.states.iter().any(|state| state.received.is_some()) {
            s.timers.after("voice/progress", PROGRESS_EVERY, load);
        }
    });
}

/// The dictation shortcut as Settings shows it (`useShortcutLabel("dictation.toggle")`), or None when it has no key.
pub fn shortcut_label(s: &State) -> Option<String> {
    let rules = &s.settings.keys.state.rules;
    let known = rules.iter().any(|rule| rule.command == "dictation.toggle");
    let key = if known { primary_key_for(rules, "dictation.toggle", None)? } else { DEFAULT_DICTATION_KEY };
    key_label_for(key, super::keybindings::logic::IS_MAC)
}

fn card(look: Look, rows: Vec<El>) -> El {
    let t = look.t;
    let mut card = col().w_full().radius(RADIUS_CARD).border(1.0, t.line).fill(t.surface).clip_rounded(RADIUS_CARD);
    for (i, r) in rows.into_iter().enumerate() {
        if i > 0 {
            card = card.child(rune::el().h(1.0).w_full().fill(t.line));
        }
        card = card.child(r);
    }
    card
}

fn heading(look: Look, s: &State, title: &str) -> El {
    let t = look.t;
    let e = text(title).key(row_key(title)).font(look.ui(weight(TEXT_14, SEMIBOLD))).color(t.ink).px(4.0).role("heading").level(3);
    if lit(s, title) { e.fill(t.hover2) } else { e }
}

/// A select that can't be opened now (`Select disabled`): its trigger, dimmed.
fn disabled_select(look: Look, key: &str, label: &str, value: &str) -> El {
    let t = look.t;
    let trigger = row()
        .key(format!("{key}-value"))
        .role("button")
        .label(format!("{label}: {value}"))
        .h(CONTROL_MD)
        .pl(12.0)
        .pr(8.0)
        .gap(8.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .fill(t.surface)
        .child(text(value).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).min_w(0.0).truncate())
        .child(icons::glyph(&icons::ARROW_DOWN_01, IconSize::S14, t.ink3));
    with_shadows(trigger, shadow_btn(t)).disabled(true).opacity(DISABLED_OPACITY)
}

fn shortcut_row(s: &State, look: Look, key: &str) -> El {
    let t = look.t;
    let description =
        if super::keybindings::logic::IS_MAC && key == "fn" { format!("{SHORTCUT_HINT}{FN_HINT}") } else { SHORTCUT_HINT.to_string() };
    let kbd = row()
        .key("settings/dictation-shortcut")
        .px(8.0)
        .py(4.0)
        .radius(RADIUS_CONTROL)
        .border(1.0, t.line_strong)
        .fill(t.surface)
        .child(text(key).font(look.ui(weight(TEXT_13, SEMIBOLD))).color(t.ink).nowrap());
    let change = row()
        .key("settings/dictation-shortcut/change")
        .role("button")
        .label("Change")
        .focusable(true)
        .px(10.0)
        .py(4.0)
        .radius(RADIUS_CONTROL)
        .fill(t.field)
        .hover(t.hover)
        .no_window_drag()
        .child(text("Change").font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).nowrap())
        .on_press(|s: &mut State| s.settings_go(Section::Keybindings, super::Target::None));
    setting(look, s, "Shortcut", Some(&description), row().gap(8.0).center_y().child(kbd).child(change))
}

pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    let store = &s.settings.store;
    let key = shortcut_label(s).unwrap_or_else(|| "None".into());
    let fix_options = FIX_MODELS
        .iter()
        .map(|(value, label)| Opt::new(if *value == "auto" { format!("{label} (the Chat's agent)") } else { (*label).to_string() }))
        .collect::<Vec<_>>();
    let fix_index = FIX_MODELS.iter().position(|(value, _)| *value == store.dictation_fix_model).unwrap_or(0);
    let fix_model = if store.dictation_fix_up {
        select_opts(look, s, "settings/dictation-fix-model", "Fix-up model", fix_options, fix_index, 240.0, layer, |s, i, _| {
            s.settings_change(|store| store.dictation_fix_model = FIX_MODELS[i].0.into());
        })
    } else {
        disabled_select(look, "settings/dictation-fix-model", "Fix-up model", &fix_options[fix_index].label)
    };
    let model = speech_model(&store.dictation_model);
    let language_hint = if model.english {
        format!("{} only understands English. Pick an any-language model above to dictate in others.", model.name)
    } else {
        LANGUAGE_HINT.to_string()
    };
    let language = if model.english {
        disabled_select(look, "settings/dictation-language", "Dictation language", "English")
    } else {
        let index = LANGUAGES.iter().position(|(code, _)| *code == store.dictation_language).unwrap_or(0);
        let options = LANGUAGES.iter().map(|(_, name)| Opt::new(*name)).collect();
        select_opts(look, s, "settings/dictation-language", "Dictation language", options, index, 240.0, layer, |s, i, _| {
            s.settings_change(|store| store.dictation_language = LANGUAGES[i].0.into());
        })
    };
    let dictation = col()
        .w_full()
        .child(
            card(
                look,
                vec![
                    check(look, s, ENABLE, Some(ENABLE_HINT), store.dictation_enabled, |s, on| {
                        s.settings_change(|store| store.dictation_enabled = on)
                    }),
                    shortcut_row(s, look, &key),
                ],
            )
            .mb(16.0),
        )
        .child(heading(look, s, "How the shortcut works").mb(8.0))
        .child(cards::compact(
            look,
            s,
            "settings/dictation-shortcut-mode",
            "How the shortcut works",
            &SHORTCUT_MODES,
            &store.dictation_shortcut_mode,
            |id| cards::shortcut(look, id == "hold", &key),
            |s, id| s.settings_change(|store| store.dictation_shortcut_mode = id.into()),
        ))
        .child(heading(look, s, "When dictation finishes").mt(16.0).mb(8.0))
        .child(cards::compact(
            look,
            s,
            "settings/dictation-action",
            "When dictation finishes",
            &ACTIONS,
            &store.dictation_action,
            |id| cards::dictation(look, id == "send"),
            |s, id| s.settings_change(|store| store.dictation_action = id.into()),
        ))
        .child(
            card(
                look,
                vec![
                    check(look, s, "Spoken symbols", Some(SYMBOLS_HINT), store.dictation_symbols, |s, on| {
                        s.settings_change(|store| store.dictation_symbols = on)
                    }),
                    check(look, s, "Fix names with AI", Some(FIX_UP_HINT), store.dictation_fix_up, |s, on| {
                        s.settings_change(|store| store.dictation_fix_up = on)
                    }),
                    setting(look, s, "Fix-up model", Some(FIX_MODEL_HINT), fix_model),
                ],
            )
            .mt(16.0),
        )
        .child(heading(look, s, "Speech model").mt(16.0))
        .child(super::rows::note(look, MODELS_HINT).px(4.0).mb(8.0))
        .child(models::list(s, look, layer))
        .child(card(look, vec![setting(look, s, "Language", Some(&language_hint), language)]).mt(16.0));
    col().w_full().child(super::rows::page_title(look, "Voice")).child(choice_group(look, s, "Dictation", dictation))
}

/// The page as its snapshot scene shows it.
pub fn scene(s: &mut State) {
    s.open_settings(Some(Section::Voice));
    s.settings.query.focused = false;
}
