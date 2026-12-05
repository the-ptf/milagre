//! The side question (`useBtw`, `useSideQuestions` and `BtwOverlay.tsx`): `/btw <question>` asks `chat:btw` about the
//! open Chat without adding to it, and its answer shows over the composer while it runs and after. The Chat's last
//! one is read (`chat:btw-read`) when the Chat opens; a `chat:btw-event` push for it then wins over the read. Stop
//! sends `chat:btw-stop`; Dismiss, its button or Escape, hides that answer and stops it; Bring back quotes the answer
//! into the prompt as "Side question" and dismisses it. The palette's Ask a side question shows a dismissed one again.

use rune::{Anim, El, KeyEvent, Transition, Tx, col, row, text};
use serde_json::{Value, json};

use crate::app::State;
use crate::data::{SideAnswer, SideStatus, btw_channel};
use crate::icons;
use crate::logic::activity::send_retry::ipc_error_message;
use crate::logic::copy::js;
use crate::logic::identity::scopes::computer_of_key;
use crate::logic::prompts::parts::composer_quote;
use crate::settings::keybindings::view::keycap;
use crate::theme::Look;
use crate::theme::elevation::{GLASS_ALPHA, shadow_composer, with_shadows};
use crate::theme::metrics::{RADIUS_INLINE, RADIUS_WINDOW};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_12, weight};
use crate::ui::button::{Button, IconButton, IconSide, Size, Variant};
use crate::ui::motion::{BASE, EASE_ENTER, curve};
use crate::workspace::panel::changes::kit::mono;

/// The overlay's key (`data-btw-overlay`).
pub const OVERLAY: &str = "composer/btw";
pub const STOP: &str = "composer/btw/stop";
pub const BRING_BACK: &str = "composer/btw/bring-back";
pub const DISMISS: &str = "composer/btw/dismiss";
/// The answer (`data-btw-answer`).
pub const ANSWER: &str = "composer/btw/answer";
const READ: &str = "composer/btw-read";
const ASK: &str = "composer/btw-ask";
const STOP_CALL: &str = "composer/btw-stop";
/// The answer's scroller (`ScrollArea`).
pub const BODY: &str = "composer/btw/body";
/// The header: a 24-high row in `py-2`, over its border.
const HEADER: f32 = 41.0;
/// `max-h-[min(340px,48vh)]`.
const MAX_HEIGHT: f32 = 340.0;
const MAX_SHARE: f32 = 0.48;

/// The open Chat's side question.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Side {
    /// The Chat it was read for.
    pub chat: Option<String>,
    pub state: Option<SideAnswer>,
    /// The answer Dismiss hid, by its request.
    pub dismissed: Option<String>,
    /// The Chat's side-question pushes seen so far.
    pushes: u64,
    /// A push landed since the Chat opened, so the read's answer is older.
    pushed: bool,
    asked: u64,
}

impl Side {
    /// What the overlay shows: the Chat's answer, unless Dismiss hid it.
    pub fn shown(&self) -> Option<&SideAnswer> {
        let state = self.state.as_ref()?;
        (Some(&state.chat_id) == self.chat.as_ref() && Some(&state.request_id) != self.dismissed.as_ref()).then_some(state)
    }
}

fn open_chat(s: &State) -> Option<String> {
    let c = &s.composer;
    c.chat.as_ref().filter(|_| c.new_chat.is_none()).map(|chat| chat.key.clone())
}

/// Follows the open Chat: reads its side question when it changed, and takes the pushes for it since.
pub fn poll(s: &mut State) -> bool {
    let Some(key) = open_chat(s) else { return false };
    if s.composer.btw.chat.as_deref() != Some(key.as_str()) {
        follow(s, &key);
        return true;
    }
    let channel = btw_channel(&key);
    let pushes = s.source.topic(&channel);
    if pushes == s.composer.btw.pushes {
        return false;
    }
    let payload = s.source.last_push(&channel).unwrap_or_default();
    let side = &mut s.composer.btw;
    side.pushes = pushes;
    side.pushed = true;
    side.state = SideAnswer::decode(&payload["btw"]);
    true
}

fn follow(s: &mut State, key: &str) {
    let pushes = s.source.topic(&btw_channel(key));
    s.composer.btw = Side { chat: Some(key.to_owned()), pushes, ..Side::default() };
    let wanted = key.to_owned();
    s.settings_request(READ, computer_of_key(key), "chat:btw-read", json!([key]), move |s, answer| {
        let side = &s.composer.btw;
        if side.chat.as_deref() != Some(wanted.as_str()) || side.pushed || side.state.is_some() {
            return;
        }
        if let Ok(answer) = answer {
            s.composer.btw.state = SideAnswer::decode(&answer);
        }
    });
}

impl State {
    /// Asks `question` about the open Chat with the composer's model; an empty one only shows a dismissed answer
    /// again.
    pub fn composer_btw_ask(&mut self, question: &str) {
        let Some(key) = open_chat(self) else { return };
        if self.composer.btw.chat.as_deref() != Some(key.as_str()) {
            follow(self, &key);
        }
        let c = &self.composer;
        let mut request = json!({ "chatId": key, "prompt": question, "provider": c.provider, "model": c.model });
        if let Some(effort) = c.effort {
            request["effort"] = json!(effort);
        }
        let side = &mut self.composer.btw;
        side.dismissed = None;
        if js::trim(question).is_empty() {
            return;
        }
        side.asked += 1;
        let pending = format!("pending-{}", side.asked);
        side.state = Some(SideAnswer {
            request_id: pending.clone(),
            chat_id: key.clone(),
            question: question.to_owned(),
            text: String::new(),
            status: SideStatus::Running,
            error: None,
            tool: None,
        });
        let computer = computer_of_key(&key).to_owned();
        self.settings_request(ASK, &computer, "chat:btw", json!([request]), move |s, answer| {
            if s.composer.btw.chat.as_deref() != Some(key.as_str()) {
                return;
            }
            let side = &mut s.composer.btw;
            match answer {
                Ok(answer) => {
                    let Some(next) = SideAnswer::decode(&answer) else { return };
                    if side.state.as_ref().map(|held| &held.request_id) != Some(&next.request_id) {
                        side.state = Some(next);
                    }
                }
                Err(error) => {
                    if let Some(held) = side.state.as_mut().filter(|held| held.request_id == pending) {
                        held.status = SideStatus::Failed;
                        held.error = Some(ipc_error_message(&error.to_string()).to_owned());
                    }
                }
            }
        });
    }

    /// Stop: `chat:btw-stop`; the host's push says when it stopped.
    pub fn composer_btw_stop(&mut self) {
        let Some(key) = self.composer.btw.chat.clone() else { return };
        self.settings_request(STOP_CALL, computer_of_key(&key), "chat:btw-stop", json!([key]), |_, _: anyhow::Result<Value>| {});
    }

    /// Dismiss: hides the answer, stops it, and gives the prompt the keyboard.
    pub fn composer_btw_dismiss(&mut self, tx: &mut Tx) {
        let side = &mut self.composer.btw;
        if let Some(state) = &side.state {
            side.dismissed = Some(state.request_id.clone());
        }
        self.composer_btw_stop();
        tx.focus(super::editor::INPUT, false);
    }

    /// Bring back: the answer as a "Side question" quote in the prompt, then Dismiss.
    pub fn composer_btw_bring_back(&mut self, tx: &mut Tx) {
        let Some(state) = self.composer.btw.shown() else { return };
        let quote = composer_quote(&state.text, Some("Side question"));
        self.composer_add_quotes(quote.into_iter().collect(), tx);
        self.composer_btw_dismiss(tx);
    }

    /// Escape while the answer shows dismisses it, before anything else hears the key.
    pub fn composer_btw_escape(&mut self, key: &KeyEvent, tx: &mut Tx) -> bool {
        if key.key != rune::Key::Escape || open_chat(self).is_none() || self.composer.btw.shown().is_none() {
            return false;
        }
        self.composer_btw_dismiss(tx);
        true
    }
}

fn header(look: Look, state: &SideAnswer) -> El {
    let t = look.t;
    let running = state.running();
    let chip = row()
        .px(6.0)
        .py(2.0)
        .radius(RADIUS_INLINE)
        .fill(t.hover)
        .child(text("/btw").font(weight(mono(look, 11.0), MEDIUM)).color(t.ink).nowrap());
    let question = text(state.question.clone()).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink).wrap().grow(1.0).min_w(0.0);
    let busy = running.then(|| {
        let tool = state
            .tool
            .clone()
            .map(|tool| text(tool).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3).nowrap().truncate().max_w(160.0));
        row().gap(6.0).center_y().child(crate::ui::spinner(t, 12.0)).children(tool)
    });
    let stop = running.then(|| {
        Button::new(STOP, "Stop")
            .variant(Variant::Secondary)
            .size(Size::Xs)
            .on_press(|s: &mut State, _: &mut Tx| s.composer_btw_stop())
            .build(look)
    });
    let bring_back = (!running && !js::trim(&state.text).is_empty()).then(|| {
        Button::new(BRING_BACK, "Bring back")
            .variant(Variant::Secondary)
            .size(Size::Xs)
            .on_press(|s: &mut State, tx: &mut Tx| s.composer_btw_bring_back(tx))
            .build(look)
    });
    let dismiss = IconButton::new(DISMISS, &icons::CANCEL_01, "Dismiss side answer")
        .size(IconSide::S24)
        .on_press(|s: &mut State, tx: &mut Tx| s.composer_btw_dismiss(tx))
        .build(look);
    let actions = row().gap(6.0).center_y().children(stop).children(bring_back).child(keycap(look, "Esc", true)).child(dismiss);
    row()
        .w_full()
        .gap(8.0)
        .px(12.0)
        .py(8.0)
        .center_y()
        .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
        .child(chip)
        .child(question)
        .children(busy)
        .child(actions)
}

fn body(s: &State, look: Look, state: &SideAnswer) -> El {
    let t = look.t;
    let running = state.running();
    let answer = if !js::trim(&state.text).is_empty() {
        Some(crate::markdown::side_answer(s, look, ANSWER, &state.text, running))
    } else if running {
        let words = state.tool.as_ref().map_or_else(|| "Thinking…".to_owned(), |tool| format!("Running {tool}…"));
        Some(text(words).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).wrap())
    } else {
        None
    };
    let error = state.error.as_deref().map(|error| crate::settings::browser::parts::inline_error(look, error, 12.0));
    col().w_full().px(12.0).py(10.0).gap(8.0).children(answer).children(error)
}

/// The answer over the composer; `None` while there is none to show.
pub fn overlay(s: &State, look: Look) -> Option<El> {
    open_chat(s)?;
    let state = s.composer.btw.shown()?;
    let t = look.t;
    let height = MAX_HEIGHT.min(s.window()[1] * MAX_SHARE);
    let card = col()
        .key(OVERLAY)
        .role("region")
        .label("Side question")
        .w_full()
        .max_h(height)
        .mb(6.0)
        .radius(RADIUS_WINDOW)
        .border(1.0, t.line_strong)
        .fill(t.surface.alpha(GLASS_ALPHA))
        .clip_rounded(RADIUS_WINDOW)
        .child(header(look, state))
        .child(body(s, look, state).key(BODY).max_h(height - HEADER).scroll(rune::ScrollSpec::default()))
        .transition(Transition::offset(0.0, 4.0))
        .transition_motion(curve(BASE, EASE_ENTER, look.ap.motion), Anim::INSTANT);
    Some(with_shadows(card, shadow_composer(t)))
}
