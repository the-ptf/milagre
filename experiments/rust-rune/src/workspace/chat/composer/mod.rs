//! The composer (`PromptComposer.tsx`, `ChatComposer.tsx`): the prompt editor with its chips and `@` / `/` menu, the
//! attachments, the PR pill and the queued messages docked above it, the bar (attach, the model chip that opens the
//! picker with the permission mode in its footer, the context capsule, send or stop), and the note under a Chat that
//! takes no messages. With [`Composer::new_chat`] set, the card shows the new-Chat tray instead of the open Chat.
//!
//! [`Composer`] is the state, kept on [`State`]; `actions.rs` holds what input does to it, each step a method on
//! `State` so tests and scenes can call it. Every read and write goes through [`crate::data::DataSource`]: files,
//! skills and the draft when a Chat opens, the send, stop and queue moves when the user acts.

mod actions;
pub mod attachments;
mod babysit;
mod bar;
pub mod btw;
pub mod catalog;
mod commands;
mod context;
pub mod dictation;
mod editor;
pub mod footer;
mod ledge;
mod link_new_chat;
mod menu;
mod menu_view;
mod new_chat;
pub mod picker;
pub mod prompt;
pub mod provider_setup;
mod queue;
pub mod scenes;
pub mod send;
mod sent;
pub mod suggestion;

#[cfg(test)]
mod btw_tests;
#[cfg(test)]
mod link_new_chat_tests;
#[cfg(test)]
mod menu_tests;
#[cfg(test)]
mod sent_tests;
#[cfg(test)]
mod tests;

use std::sync::Arc;

use rune::{El, TextEdit, col};

pub use attachments::Attachment;
pub use bar::MODEL_CHIP;
pub use editor::{INPUT, prompt_key};
pub use menu::{MenuRow, MenuScope, MenuState, Pick};
pub use new_chat::{NewChat, NewChatLink, NewChatProject};
pub use prompt::{History, Known, MenuKind, PromptToken};
pub use send::{SendAction, SendState};
pub use sent::poll;

use crate::app::State;
use crate::data::{ChatId, DataFuture, DataSource, Delivery, LOCAL, PermissionMode, Polled, QueuedMessage, ScopeKey, Skill, poll_once};
use crate::logic::prompts::mentions::{MentionChat, MentionComputer};
use crate::theme::Look;
use crate::ui::overlay::Layer;

/// The composer's distance from the window's bottom: the wrap's `p-1.5` and the App's `pb-3`.
pub const COMPOSER_BOTTOM: f32 = 18.0;
/// DESIGN.md "Radius": the composer card is 14.
pub const COMPOSER_RADIUS: f32 = 14.0;
/// The prompt's padding inside the card and the bar's height under it.
pub const COMPOSER_PAD: f32 = 12.0;
/// `ARCHIVED_CHAT_NOTE` and `RUN_WORKTREE_REMOVED_NOTE`.
pub const ARCHIVED_CHAT_NOTE: &str = "This Chat is archived. Restore it to send a message.";
pub const RUN_WORKTREE_REMOVED_NOTE: &str =
    "This Run's Worktree was removed because the Run left nothing in it. Start a new Chat to continue.";

/// `composerBlock`: why the open Chat takes no messages, and whether Restore Chat brings it back.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Block {
    pub note: &'static str,
    pub restore: bool,
}

impl Block {
    pub fn of(session: &crate::data::Chat) -> Option<Block> {
        if session.archived {
            Some(Block { note: ARCHIVED_CHAT_NOTE, restore: true })
        } else if session.former_worktree.is_some() {
            Some(Block { note: RUN_WORKTREE_REMOVED_NOTE, restore: false })
        } else {
            None
        }
    }
}

/// Where layout put the Chat card, the composer and its card, and the model chip, in window points: the picker's
/// placement and the pill panels' lift read them.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Anchors {
    pub chat: [f32; 4],
    /// The composer with what docks on it (PR pill, queue, note).
    pub dock: [f32; 4],
    pub card: [f32; 4],
    pub model_chip: [f32; 4],
}

impl Anchors {
    /// A layout handler keeping the rect `pick` names. Only a pill's panel, the model picker and a composer menu draw
    /// from these, so while none is open the view doesn't build again for them.
    pub fn keep(pick: fn(&mut Anchors) -> &mut [f32; 4]) -> impl Fn(&mut State, [f32; 4], &mut rune::Tx) + 'static {
        move |s: &mut State, rect: [f32; 4], tx: &mut rune::Tx| {
            let mut anchors = *rune::Tracked::untracked(&s.composer_anchors);
            *pick(&mut anchors) = rect;
            if anchors != *rune::Tracked::untracked(&s.composer_anchors) {
                *s.composer_anchors = anchors;
            }
            let shown = s.chat_column.pills.open.is_some() || s.surfaces.is_open(bar::MODEL_CHIP) || s.composer.open_menu().is_some();
            if !shown {
                tx.live_only();
            }
        }
    }
}

/// The PR blocker the open Chat's pill offers (`pullRequestAction`), with the request it sends.
#[derive(Clone, Debug, PartialEq)]
pub struct PrPill {
    pub blocker: crate::logic::prs::blockers::Blocker,
    pub pr: crate::data::PullRequest,
    pub context: crate::logic::prs::action::PrActionContext,
}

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

pub use picker::PickerState;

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
    /// The passages quoted into the draft (`[Quote #N]` names `quotes[N - 1]`), kept when a chip goes so undo brings it back.
    pub quotes: Vec<crate::logic::prompts::parts::ComposerQuote>,
    /// When the window last heard an Escape that could start Esc Esc, on the window clock.
    pub escape_at: Option<f64>,
    /// Why the last attachment or send failed, shown over the attachments.
    pub error: Option<String>,
    pub files: Vec<Arc<str>>,
    pub skills: Vec<Skill>,
    /// The scope's skills haven't been read yet: `/` with no match says "Loading skills…".
    pub skills_loading: bool,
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
    pub babysit: babysit::Babysit,
    pub context_card: bool,
    pub new_chat: Option<NewChat>,
    /// `/compact` waits for the running turn.
    pub compact_queued: bool,
    /// The queue entry of the `/compact` that waits.
    compact_id: Option<Arc<str>>,
    pub block: Option<Block>,
    /// The open Chat's PRs (`chatPullRequests`), which the PR pill reads.
    pub prs: Vec<crate::data::PullRequest>,
    /// `dismissedBlockers`: the PR blockers whose pill was used, kept across Chats like the history.
    pub pr_dismissed: Vec<String>,
    /// Every model the picker offers: the computer's reported lists, the catalog where a provider reported none.
    pub models: Arc<[catalog::ModelOption]>,
    /// Queue entries made here get ids from this count.
    next_queued: u64,
    /// The new Chat a send started, opened once the window lists it.
    pub opening: Option<String>,
    /// Sends made here, each waiting on its own slot.
    sends: u64,
    /// Sends the host hasn't answered: until then the composer shows what they will do.
    unanswered: usize,
    /// The Chat changed while a send was unanswered.
    behind: bool,
    /// The open Chat's side question.
    pub btw: btw::Side,
    /// Files hover the Chat, which takes them anywhere on it.
    pub drop_over: bool,
    /// The compact composer opened into the tall layout: the prompt wrapped, and it stays until the draft is empty.
    pub grown: bool,
}

impl Default for Composer {
    fn default() -> Self {
        let model = catalog::recommended(&catalog::CATALOG, catalog::DEFAULT_PROVIDER);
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
            quotes: Vec::new(),
            escape_at: None,
            error: None,
            files: Vec::new(),
            skills: Vec::new(),
            skills_loading: false,
            skill_names: menu::command_names(&[]),
            chats: Vec::new(),
            computers: Vec::new(),
            menu: MenuState::default(),
            history: History::default(),
            follow_ups: Delivery::Now,
            suggestion: None,
            picker: PickerState::default(),
            babysit: babysit::Babysit::default(),
            context_card: false,
            new_chat: None,
            compact_queued: false,
            compact_id: None,
            block: None,
            prs: Vec::new(),
            pr_dismissed: Vec::new(),
            models: catalog::CATALOG.to_vec().into(),
            next_queued: 0,
            opening: None,
            sends: 0,
            unanswered: 0,
            behind: false,
            btw: btw::Side::default(),
            drop_over: false,
            grown: false,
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

/// What the picker offers on the scope's computer.
pub fn models_of(source: &dyn DataSource, scope: &ScopeKey) -> Arc<[catalog::ModelOption]> {
    let reports = ready_now(source.models(scope.clone())).and_then(Result::ok).unwrap_or_default();
    catalog::merge(&reports).into()
}

impl Composer {
    /// The composer of the Chat `key`, read from `source`: its provider, model, permission, context and queue, the
    /// Project's files and skills, the Chats and computers `@` names, and the Chat's draft. History carries over.
    pub fn load(source: &dyn DataSource, key: &str, running: bool, history: History) -> Composer {
        let mut composer = Composer { history, running, ..Composer::default() };
        let Some(chat) = ChatRef::parse(key) else { return composer };
        composer.read_models(source, &chat.scope);
        let state = ready_now(source.read_state(chat.scope.clone())).and_then(Result::ok).map(|read| read.state);
        if let Some(state) = &state {
            if let Some(session) = state.chat(chat.id) {
                composer.read_chat(source, &chat.scope, state, session);
                composer.provider = catalog::provider_id(session.provider_id.as_deref());
                let last = session.summary.as_ref().and_then(|summary| summary.last_model.clone());
                let models = composer.models.clone();
                let model = last.as_deref().and_then(|id| catalog::find(&models, id)).filter(|model| model.provider == composer.provider);
                let model = model.unwrap_or_else(|| catalog::recommended(&models, composer.provider));
                composer.model = model.id;
                composer.effort = catalog::effort_for(model, None);
                composer.permission = session.permission_mode.unwrap_or_default();
            }
            composer.read_mentions(state);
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
        composer.read_lists(source, &chat.scope);
        let draft = ready_now(source.draft(key.into())).and_then(Result::ok).flatten();
        composer.chat = Some(chat);
        if let Some(draft) = draft {
            composer.edit = prompt::edit_from(&draft, composer.known());
        }
        composer
    }

    /// What the host keeps for the Chat and changes under an open composer: its queue, context use, suggestion, limit
    /// and PRs.
    fn read_chat(&mut self, source: &dyn DataSource, scope: &ScopeKey, state: &crate::data::ScopeState, session: &crate::data::Chat) {
        self.context = session.context_usage.map(|usage| (usage.used, usage.size));
        self.queued = session.queued.clone();
        self.queue_held = session.queue_held;
        self.suggestion = session.suggestion.as_ref().map(|suggestion| suggestion.text.to_string());
        self.block = Block::of(session);
        self.prs = chat_prs(source, scope, state, session);
    }

    fn read_mentions(&mut self, state: &crate::data::ScopeState) {
        self.chats = state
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

    /// The open Chat changed on the host: reads what it changes under the composer, never the draft or the picker's
    /// choices. An unanswered send keeps what it shows until its answer.
    pub fn follow(&mut self, source: &dyn DataSource, running: bool) {
        if self.unanswered > 0 {
            self.behind = true;
            return;
        }
        self.behind = false;
        let Some(chat) = self.chat.clone() else { return };
        self.running = running;
        self.compacting &= running;
        let Some(state) = ready_now(source.read_state(chat.scope.clone())).and_then(Result::ok).map(|read| read.state) else { return };
        if let Some(session) = state.chat(chat.id) {
            self.read_chat(source, &chat.scope, &state, session);
            let waiting = self.queued.iter().find(|message| message.compaction).map(|message| message.id.clone());
            self.compact_queued = waiting.is_some();
            self.compact_id = waiting;
        }
        self.read_mentions(&state);
    }

    /// The `@` files and `/` skills of `scope`, as far as the source holds them yet.
    pub fn read_lists(&mut self, source: &dyn DataSource, scope: &ScopeKey) {
        self.files = ready_now(source.project_files(scope.clone())).and_then(Result::ok).unwrap_or_default();
        self.skills = ready_now(source.skills(scope.clone())).and_then(Result::ok).unwrap_or_default();
        self.skills_loading = !source.skills_ready(scope);
        self.skill_names = menu::command_names(&self.skills);
    }

    /// What turns names in the prompt into chips.
    pub fn known(&self) -> Known<'_> {
        Known {
            files: &self.files,
            skills: &self.skill_names,
            chats: &self.chats,
            computers: &self.computers,
            images: self.attachments.iter().filter(|attachment| attachment.is_image()).count(),
            quotes: &self.quotes,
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
            quotes: &self.quotes,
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
            blocked: self.block.is_some(),
            dictating: false,
        }
    }

    pub fn model_option(&self) -> &catalog::ModelOption {
        catalog::find(&self.models, self.model).unwrap_or_else(|| catalog::recommended(&self.models, self.provider))
    }

    /// The scope's computer's reported models over the catalog (`mergeModels`).
    pub fn read_models(&mut self, source: &dyn DataSource, scope: &ScopeKey) {
        self.models = models_of(source, scope);
    }

    /// `promptPlaceholder`, or Claude's predicted follow-up while the prompt is empty and nothing runs.
    pub fn placeholder(&self) -> Option<&str> {
        let state = self.send_state();
        state.running_placeholder().or_else(|| self.suggestion.as_deref().filter(|_| self.edit.text.is_empty() && !state.running))
    }

    /// The PR pill (`pullRequestAction`): the most urgent blocker on the Chat's PRs not used yet.
    pub fn pr_pill(&self) -> Option<PrPill> {
        if self.new_chat.is_some() || self.chat.is_none() {
            return None;
        }
        let (pr, blocker) = crate::logic::prs::blockers::pull_request_action(&self.prs, &self.pr_dismissed)?;
        let context = crate::logic::prs::action::pull_request_action_context(blocker.key(), f64::from(pr.number?), &pr.url)?;
        Some(PrPill { blocker, pr, context })
    }

    /// Whether this Chat takes `/compact` (`canCompact`): an open Chat whose provider compacts.
    pub fn can_compact(&self) -> bool {
        self.chat.is_some()
            && self.new_chat.is_none()
            && crate::logic::identity::capabilities::provider_capabilities(Some(self.provider)).compact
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

    /// What the open menu's selection belongs to: the token's kind and query and the Project it searches.
    pub fn menu_scope(&self, token: &PromptToken) -> MenuScope {
        let project = match (&self.new_chat, &self.chat) {
            (Some(tray), _) => tray.chosen().map(|project| format!("{}:{}", project.computer, project.path)).unwrap_or_default(),
            (None, Some(chat)) => chat.scope.0.to_string(),
            (None, None) => String::new(),
        };
        (token.kind, token.query.clone(), project)
    }

    /// Holds the open menu's selection on its row, or starts a new scope at the first row.
    pub fn follow_menu(&mut self) {
        let open = self.open_menu().map(|(token, rows)| (self.menu_scope(&token), rows));
        match open {
            Some((scope, rows)) => self.menu.follow(Some(scope), &rows),
            None => self.menu.follow(None, &[]),
        }
    }

    /// The open menu's selected row, by its index in the rows.
    pub fn menu_selected(&self) -> Option<usize> {
        let (token, rows) = self.open_menu()?;
        Some(self.menu.selected(Some(&self.menu_scope(&token)), &rows))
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
///
/// It is a zone, with what it draws over the window (a menu, the picker, the context card, a dictation notice): a
/// sidebar change or a streaming reply leaves it as it was and puts the same overlays back.
pub fn view(s: &State, look: Look, column: f32, layer: &mut Layer) -> El {
    let inputs = (look.stamp(), column.to_bits(), s.window().map(f32::to_bits));
    crate::ui::zone::zone_over("composer/dock", inputs, &s.overlays, layer, |over| dock(s, look, column, over))
}

fn dock(s: &State, look: Look, column: f32, layer: &mut Layer) -> El {
    let ledge = queue::view(s, look).map(|queue| ledge::view(look, "composer/ledge", [queue]));
    let card = editor::card(s, look, layer);
    let suggestion = suggestion::tray(s, look);
    let card = if ledge.is_some() || suggestion.is_some() { card.mt(-ledge::OVERLAP) } else { card };
    col()
        .key("composer/dock")
        .on_layout_tx(Anchors::keep(|a| &mut a.dock))
        .w_full()
        .max_w(column)
        .mb(COMPOSER_BOTTOM)
        .children(btw::overlay(s, look))
        .children(provider_setup::card(s, look))
        .children(menu_view::tray(s, look, menu_view::Tray::Docked))
        .children(babysit::tray(s, look))
        .children(suggestion)
        .children(ledge)
        .child(card)
        .children(footer::note(s, look))
}

/// The open Chat's PRs (`chatPullRequests`): the ones its summary names and its Worktree branch's, as the host's
/// poll last read them.
fn chat_prs(
    source: &dyn DataSource,
    scope: &ScopeKey,
    state: &crate::data::ScopeState,
    session: &crate::data::Chat,
) -> Vec<crate::data::PullRequest> {
    let Some(worktree) = state.worktree_of(session) else { return Vec::new() };
    let refs = session.summary.as_ref().map(|summary| summary.pull_requests.clone()).unwrap_or_default();
    let snapshot = ready_now(source.pull_requests(scope.clone())).and_then(Result::ok).unwrap_or_default();
    snapshot.chat_pull_requests(&worktree.path, &refs)
}

/// The card's body while the new-Chat tray is open: its heading and tray.
pub fn new_chat_view(s: &State, look: Look, column: f32, layer: &mut Layer) -> El {
    new_chat::view(s, look, column, layer)
}
