//! The composer (`PromptComposer.tsx`, `ChatComposer.tsx`): the prompt editor with its chips and `@` / `/` menu, the
//! attachments and the queued messages docked above it, and the bar (attach, model and effort, permission, the
//! context meter, send or stop). With [`Composer::new_chat`] set, the card shows the new-Chat tray instead of the
//! open Chat.
//!
//! [`Composer`] is the state, kept on [`State`]; `actions.rs` holds what input does to it, each step a method on
//! `State` so tests and scenes can call it. Every read and write goes through [`crate::data::DataSource`]: files,
//! skills and the draft when a Chat opens, the send, stop and queue moves when the user acts.

mod actions;
mod attachments;
mod bar;
pub mod catalog;
mod context;
mod editor;
mod menu;
mod new_chat;
mod picker;
pub mod prompt;
mod queue;
pub mod scenes;
pub mod send;

#[cfg(test)]
mod tests;

use std::sync::Arc;

use rune::{El, TextEdit, col};

pub use attachments::Attachment;
pub use menu::{MenuRow, MenuState, Pick};
pub use new_chat::{NewChat, NewChatProject};
pub use prompt::{History, Known, MenuKind, PromptToken};
pub use send::{SendAction, SendState};

use crate::app::State;
use crate::data::{ChatId, DataFuture, DataSource, Delivery, LOCAL, PermissionMode, Polled, QueuedMessage, ScopeKey, Skill, poll_once};
use crate::logic::prompts::mentions::{MentionChat, MentionComputer};
use crate::theme::Look;
use crate::ui::overlay::Layer;

/// The composer's distance from the window's bottom, and the space it leaves under the transcript.
pub const COMPOSER_BOTTOM: f32 = 24.0;
/// DESIGN.md "Radius": the composer card is 14.
pub const COMPOSER_RADIUS: f32 = 14.0;
/// The prompt's padding inside the card and the bar's height under it.
pub const COMPOSER_PAD: f32 = 12.0;
/// The prompt's height in lines: one at rest, growing to eight before it scrolls.
pub const PROMPT_LINES: (usize, usize) = (2, 8);

/// The open Chat the composer writes to.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ChatRef {
    /// The Chat key (`<scope>#<id>`): the draft's key and the row the lists show.
    pub key: String,
    pub scope: ScopeKey,
    pub id: ChatId,
}

impl ChatRef {
    pub fn parse(key: &str) -> Option<ChatRef> {
        let (scope, id) = key.rsplit_once('#')?;
        Some(ChatRef { key: key.to_owned(), scope: ScopeKey(scope.into()), id: id.parse().ok()? })
    }
}

/// The model picker's own state: the provider tab it shows, its search and the highlighted row.
#[derive(Clone, Debug, Default)]
pub struct PickerState {
    pub provider: Option<&'static str>,
    pub search: TextEdit,
    pub active: usize,
}

/// Everything the composer draws from.
#[derive(Clone, Debug)]
pub struct Composer {
    pub edit: TextEdit,
    pub chat: Option<ChatRef>,
    pub running: bool,
    pub compacting: bool,
    pub provider: &'static str,
    pub model: &'static str,
    pub effort: Option<&'static str>,
    pub fast: bool,
    pub ultracode: bool,
    pub permission: PermissionMode,
    /// Tokens used and the window's size.
    pub context: Option<(f64, f64)>,
    pub queued: Vec<QueuedMessage>,
    pub queue_held: bool,
    pub attachments: Vec<Attachment>,
    /// Why the last attachment or send failed, shown over the attachments.
    pub error: Option<String>,
    pub files: Vec<Arc<str>>,
    pub skills: Vec<Skill>,
    /// Every name `/` knows: Milagre's commands and the skills.
    pub skill_names: Vec<String>,
    pub chats: Vec<MentionChat>,
    pub computers: Vec<MentionComputer>,
    pub menu: MenuState,
    pub history: History,
    /// Settings › Chat › Follow-ups.
    pub follow_ups: Delivery,
    /// Claude's predicted follow-up, which Tab takes into an empty prompt.
    pub suggestion: Option<String>,
    pub picker: PickerState,
    pub context_card: bool,
    pub new_chat: Option<NewChat>,
    /// Queue entries made here get ids from this count.
    next_queued: u64,
}

impl Default for Composer {
    fn default() -> Self {
        let model = catalog::recommended(catalog::DEFAULT_PROVIDER);
        Composer {
            edit: TextEdit::default(),
            chat: None,
            running: false,
            compacting: false,
            provider: model.provider,
            model: model.id,
            effort: catalog::effort_for(model, None),
            fast: false,
            ultracode: false,
            permission: PermissionMode::Ask,
            context: None,
            queued: Vec::new(),
            queue_held: false,
            attachments: Vec::new(),
            error: None,
            files: Vec::new(),
            skills: Vec::new(),
            skill_names: menu::command_names(&[], false),
            chats: Vec::new(),
            computers: Vec::new(),
            menu: MenuState::default(),
            history: History::default(),
            follow_ups: Delivery::Now,
            suggestion: None,
            picker: PickerState::default(),
            context_card: false,
            new_chat: None,
            next_queued: 0,
        }
    }
}

/// A source's answer when it is ready at once (both sources answer so); a pending one is dropped.
pub(crate) fn ready_now<T>(future: DataFuture<T>) -> Option<anyhow::Result<T>> {
    match poll_once(future) {
        Polled::Ready(result) => Some(result),
        Polled::Pending(_) => None,
    }
}

impl Composer {
    /// The composer of the Chat `key`, read from `source`: its provider, model, permission, context and queue, the
    /// Project's files and skills, the Chats and computers `@` names, and the Chat's draft. History carries over.
    pub fn load(source: &dyn DataSource, key: &str, running: bool, history: History) -> Composer {
        let mut composer = Composer { history, running, ..Composer::default() };
        let Some(chat) = ChatRef::parse(key) else { return composer };
        let state = ready_now(source.read_state(chat.scope.clone())).and_then(Result::ok).map(|read| read.state);
        if let Some(state) = &state {
            if let Some(session) = state.chat(chat.id) {
                composer.provider = catalog::provider_id(session.provider_id.as_deref());
                let last = session.summary.as_ref().and_then(|summary| summary.last_model.clone());
                let model = last.as_deref().and_then(catalog::find).filter(|model| model.provider == composer.provider);
                let model = model.unwrap_or_else(|| catalog::recommended(composer.provider));
                composer.model = model.id;
                composer.effort = catalog::effort_for(model, None);
                composer.permission = session.permission_mode.unwrap_or_default();
                composer.context = session.context_usage.map(|usage| (usage.used, usage.size));
                composer.queued = session.queued.clone();
                composer.queue_held = session.queue_held;
                composer.suggestion = session.suggestion.as_ref().map(|suggestion| suggestion.text.to_string());
            }
            composer.chats = state
                .sessions
                .values()
                .filter(|other| !other.archived)
                .map(|other| MentionChat {
                    id: other.id,
                    title: other.display_title(&[]),
                    branch: state.worktree_of(other).map(|worktree| worktree.name.to_string()).unwrap_or_default(),
                    at: other.summary.as_ref().and_then(|summary| summary.first_at).unwrap_or(0),
                    last_at: other.summary.as_ref().and_then(|summary| summary.last_at),
                    available: true,
                })
                .collect();
        }
        if let Some(Ok(snapshot)) = ready_now(source.computers()) {
            composer.computers = std::iter::once(MentionComputer { name: snapshot.this_mac.to_string(), is_self: true, online: true })
                .chain(snapshot.computers.iter().map(|computer| MentionComputer {
                    name: computer.name.to_string(),
                    is_self: false,
                    online: !snapshot.is_offline(&computer.id),
                }))
                .collect();
        }
        composer.files = ready_now(source.project_files(chat.scope.clone())).and_then(Result::ok).unwrap_or_default();
        composer.skills = ready_now(source.skills(chat.scope.clone())).and_then(Result::ok).unwrap_or_default();
        composer.skill_names = menu::command_names(&composer.skills, true);
        let draft = ready_now(source.draft(key.into())).and_then(Result::ok).flatten();
        composer.chat = Some(chat);
        if let Some(draft) = draft {
            composer.edit = prompt::edit_from(&draft, composer.known());
        }
        composer
    }

    /// What turns names in the prompt into chips.
    pub fn known(&self) -> Known<'_> {
        Known {
            files: &self.files,
            skills: &self.skill_names,
            chats: &self.chats,
            computers: &self.computers,
            images: self.attachments.iter().filter(|attachment| attachment.is_image()).count(),
        }
    }

    /// The prompt's editor beside what turns names in it into chips, for the edits that insert chips.
    pub fn edit_known(&mut self) -> (&mut TextEdit, Known<'_>) {
        let known = Known {
            files: &self.files,
            skills: &self.skill_names,
            chats: &self.chats,
            computers: &self.computers,
            images: self.attachments.iter().filter(|attachment| attachment.is_image()).count(),
        };
        (&mut self.edit, known)
    }

    /// The prompt the daemon would get.
    pub fn prompt(&self) -> String {
        prompt::source_of(&self.edit)
    }

    pub fn can_send(&self) -> bool {
        !crate::logic::copy::js::trim(&self.edit.text).is_empty() || !self.attachments.is_empty()
    }

    pub fn send_state(&self) -> SendState {
        SendState {
            can_send: self.can_send(),
            running: self.running && self.new_chat.is_none(),
            can_steer: catalog::can_steer(self.provider),
            follow_ups: self.follow_ups,
            compacting: self.compacting,
            blocked: false,
        }
    }

    pub fn model_option(&self) -> &'static catalog::ModelOption {
        catalog::find(self.model).unwrap_or_else(|| catalog::recommended(self.provider))
    }

    /// The `@` or `/` token the caret is in, unless Escape or a pick closed its menu.
    pub fn token(&self) -> Option<PromptToken> {
        prompt::prompt_token(&self.edit).filter(|token| !self.menu.dismissed(token))
    }

    /// The rows of the open menu, and its token.
    pub fn open_menu(&self) -> Option<(PromptToken, Vec<MenuRow>)> {
        let token = self.token()?;
        let rows = menu::rows(&token, self);
        Some((token, rows))
    }

    pub(crate) fn queued_id(&mut self) -> Arc<str> {
        self.next_queued += 1;
        format!("local-{}", self.next_queued).into()
    }

    /// The computer the open Chat runs on, by id.
    pub fn computer(&self) -> &str {
        self.chat.as_ref().map_or(LOCAL, |chat| chat.scope.computer())
    }
}

/// The composer under the transcript, `column` wide at most; its menus and pickers go into `layer`.
pub fn view(s: &State, look: Look, column: f32, layer: &mut Layer) -> El {
    let c = &s.composer;
    col()
        .key("composer/dock")
        .w_full()
        .max_w(column)
        .mb(COMPOSER_BOTTOM)
        .gap(8.0)
        .children((!c.queued.is_empty()).then(|| queue::view(c, look)))
        .child(editor::card(s, look, layer))
}

/// The card's body while the new-Chat tray is open: its heading and tray.
pub fn new_chat_view(s: &State, look: Look, column: f32, layer: &mut Layer) -> El {
    new_chat::view(s, look, column, layer)
}
