//! New worktree (`NewWorktreeBox.tsx` in `QuickBoxDialog`): a prompt box that starts a Chat in its own Worktree of
//! the current Project. Enter starts it and opens it; the send-and-stay chord starts it and keeps the box for the
//! next one, counting them; Escape or a press outside closes it. It doesn't open while a Link is open.

use std::sync::Arc;

use rune::{El, Key, TextEdit, Tx, col, el, row, text, text_input};

use crate::app::State;
use crate::data::{Delivery, Isolation, NewChatRequest, ScopeKey};
use crate::icons::{self, IconSize};
use crate::settings::keybindings::view::keycap;
use crate::theme::Look;
use crate::theme::elevation::{BLUR_OVERLAY, shadow_raised, with_shadows};
use crate::theme::metrics::RADIUS_WINDOW;
use crate::theme::typography::{REGULAR, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::overlay::Layer;
use crate::workspace::chat::composer::NewChat;

pub const NEW_WORKTREE: &str = "new-worktree";
pub const INPUT: &str = "new-worktree/input";
const WIDTH: f32 = 640.0;
const SEND_STAY: &str = "chat.sendStay";

/// The box while it is open.
#[derive(Debug, Default)]
pub struct NewWorktree {
    pub computer: String,
    pub project: Arc<str>,
    pub name: String,
    /// The computer's name, while it is offline.
    pub offline: Option<String>,
    pub text: TextEdit,
    pub started: u32,
    pub sending: bool,
    pub error: Option<String>,
}

fn current_project(s: &State) -> Option<(String, String)> {
    let key = s.open.as_deref()?;
    let (scope, _) = key.rsplit_once('#')?;
    let computer = ScopeKey(scope.into()).computer().to_owned();
    let path = scope.split_once('|').map_or(scope, |(_, path)| path).to_owned();
    Some((computer, path))
}

impl State {
    /// `worktree.new`: the box for the current Project, unless a Link is open or there is no Project.
    pub fn dialogs_new_worktree(&mut self, tx: &mut Tx) {
        if self.dialogs_show_new_worktree() {
            tx.focus(INPUT, true);
        }
    }

    /// The box without moving focus; whether it opened.
    pub fn dialogs_show_new_worktree(&mut self) -> bool {
        if self.link.open.is_some() {
            return false;
        }
        let current = current_project(self);
        let tray = NewChat::load(self.source.as_ref(), current.as_ref().map(|(computer, path)| (computer.as_str(), path.as_str())));
        let Some(project) = tray.chosen() else { return false };
        let computers = &self.sidebar.data.computers;
        let offline = computers.is_offline(&project.computer).then(|| computers.name_of(&project.computer).to_string());
        let mut text = TextEdit::default();
        text.focused = true;
        self.dialogs.new_worktree = Some(NewWorktree {
            computer: project.computer.to_string(),
            project: project.path.clone(),
            name: project.name.to_string(),
            offline,
            text,
            ..NewWorktree::default()
        });
        self.surfaces.close();
        true
    }

    /// Starts the typed message in a new Worktree; `open` opens its Chat and closes the box, else the box stays.
    pub fn dialogs_new_worktree_start(&mut self, open: bool) {
        let Some(dialog) = self.dialogs.new_worktree.as_mut() else { return };
        let body = dialog.text.text.trim().to_owned();
        if body.is_empty() || dialog.sending {
            return;
        }
        dialog.sending = true;
        dialog.error = None;
        let (computer, project) = (dialog.computer.clone(), dialog.project.clone());
        let mut message = self.outgoing(Delivery::Now);
        message.body = body.into();
        message.files.clear();
        message.images.clear();
        let request = NewChatRequest { computer: computer.into(), project, isolation: Isolation::Worktree, message };
        let answer = self.source.start_chat(request);
        self.settings_await("dialogs/new-worktree", answer, move |s, answer| s.dialogs_new_worktree_started(open, answer));
    }

    fn dialogs_new_worktree_started(&mut self, open: bool, answer: anyhow::Result<Option<String>>) {
        let Some(dialog) = self.dialogs.new_worktree.as_mut() else { return };
        dialog.sending = false;
        match answer {
            Err(error) => dialog.error = Some(error.to_string()),
            Ok(started) if open => {
                self.dialogs.new_worktree = None;
                if let Some(key) = started {
                    self.composer_open_started(key);
                }
            }
            Ok(_) => {
                dialog.started += 1;
                dialog.text = TextEdit::default();
                dialog.text.focused = true;
            }
        }
    }
}

fn hint(look: Look, key: &str, action: &str) -> El {
    row()
        .gap(4.0)
        .center_y()
        .child(keycap(look, key, true))
        .child(text(action.to_string()).font(look.ui(weight(TEXT_11, REGULAR))).color(look.t.ink2).nowrap())
}

fn hints(s: &State, look: Look) -> El {
    let stay = crate::platform::commands::Command::from_id(SEND_STAY).and_then(|command| s.host.keymap.menu_chord(command));
    row()
        .key("new-worktree/hints")
        .w_full()
        .mt(8.0)
        .gap(16.0)
        .justify_center()
        .child(hint(look, "Enter", "start and open"))
        .children(stay.map(|chord| hint(look, chord, "start, stay here")))
        .child(hint(look, "Escape", "close"))
}

fn send_button(look: Look, ready: bool) -> El {
    let t = look.t;
    let button =
        row().key("new-worktree/send").size(28.0, 28.0).center().radius(14.0).fill(t.ink).role("button").label("Send").child(icons::glyph(
            &icons::ARROW_UP_02,
            IconSize::S16,
            t.on_ink,
        ));
    if ready { button.on_press(|s: &mut State| s.dialogs_new_worktree_start(true)) } else { button.opacity(0.4).disabled(true) }
}

fn field(s: &State, look: Look, dialog: &NewWorktree) -> El {
    let t = look.t;
    let placeholder =
        dialog.offline.as_ref().map_or("What should the agent do?".to_string(), |name| format!("Queue a message for {name}…"));
    text_input(&dialog.text, look.ui(weight(TEXT_13, REGULAR)))
        .key(INPUT)
        .label(format!("First message for a new worktree in {}", dialog.name))
        .placeholder(placeholder, t.ink3)
        .caret(t.ink, t.accent.alpha(0.25))
        .color(t.ink)
        .w_full()
        .min_h(20.0)
        .on_edit(|s: &mut State| &mut s.dialogs.new_worktree.get_or_insert_with(NewWorktree::default).text)
        .on_key_preview(move |s: &mut State, ev, tx| {
            let context = crate::platform::keys::context(s, true);
            if s.host.keymap.command_id(&context, |chord| chord.matches_tx(ev, tx)) == Some(SEND_STAY) {
                s.dialogs_new_worktree_start(false);
                return true;
            }
            if ev.key == Key::Enter && !ev.mods.shift {
                s.dialogs_new_worktree_start(true);
                return true;
            }
            false
        })
        .disabled(s.dialogs.new_worktree.as_ref().is_some_and(|d| d.sending))
}

/// The box, when open, for the window's overlay layer.
pub fn overlay(s: &State, look: Look, layer: &mut Layer) {
    let Some(dialog) = &s.dialogs.new_worktree else { return };
    let t = look.t;
    let header = row()
        .w_full()
        .gap(12.0)
        .center_y()
        .child(
            text(format!("New worktree in {}", dialog.name))
                .font(look.ui(weight(TEXT_11, REGULAR)))
                .color(t.ink3)
                .grow(1.0)
                .min_w(0.0)
                .truncate(),
        )
        .children((dialog.started > 0).then(|| {
            text(format!("{} started", dialog.started))
                .key("new-worktree/started")
                .role("status")
                .font(look.ui(weight(TEXT_11, REGULAR)))
                .color(t.ink3)
        }));
    let ready = !dialog.text.text.trim().is_empty() && !dialog.sending;
    let card = col()
        .w_full()
        .padding(12.0)
        .gap(8.0)
        .radius(RADIUS_WINDOW)
        .fill(t.surface)
        .border(1.0, t.line)
        .child(header)
        .child(field(s, look, dialog))
        .child(row().w_full().h(28.0).justify_end().center_y().child(send_button(look, ready)));
    let error = dialog.error.clone().map(|error| {
        row()
            .key("new-worktree/error")
            .role("alert")
            .mt(8.0)
            .px(4.0)
            .gap(6.0)
            .child(icons::glyph(&icons::ALERT_CIRCLE, IconSize::S12, t.red_ink))
            .child(text(error).font(look.ui(weight(TEXT_12, REGULAR))).color(t.red_ink).w_full().wrap())
    });
    let [w, h] = s.window();
    let surface = col()
        .key(NEW_WORKTREE)
        .role("dialog")
        .label("New worktree")
        .w(WIDTH.min(w - 32.0))
        .child(with_shadows(card, shadow_raised(t)))
        .children(error)
        .child(hints(s, look))
        .modal_tx(true, |s: &mut State, _: &mut Tx| s.dialogs.new_worktree = None);
    scrimmed(look, "new-worktree-scrim", h, surface, layer);
}

/// A quick box over the palette's scrim, where the palette sits.
pub fn scrimmed(look: Look, key: &str, h: f32, surface: El, layer: &mut Layer) {
    let t = look.t;
    layer.push(el().key(key).absolute(0.0, 0.0).w_full().h_full().fill(t.scrim).backdrop_blur(BLUR_OVERLAY).a11y_hidden());
    layer.push(col().absolute(0.0, 0.0).w_full().h_full().items_center().pt((h * 0.14).min(100.0)).child(surface));
}
