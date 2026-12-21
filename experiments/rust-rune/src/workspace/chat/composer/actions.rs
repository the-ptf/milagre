//! What input does to the composer, as methods on [`State`]: the editor's keys (`PromptComposer.tsx` `onKeyDown`),
//! pastes and drops, the menu's picks, sending, stopping and the queue, the picker's choices and the new-Chat tray.
//! Writes go through [`crate::data::DataSource`].

use std::path::PathBuf;

use rune::{ClipboardContent, Key, KeyEvent, Tx};

use super::attachments::{ERROR_PASTE, ERROR_SIZE, MAX_IMAGE_BYTES};
use super::sent::Unsent;
use super::{Attachment, ChatRef, Composer, NewChat, SendAction, catalog, prompt, ready_now};
use crate::app::State;
use crate::data::{Delivery, LOCAL, NewChatRequest, OutgoingMessage, Provider, QueuedMessage, ScopeKey, then};
use crate::logic::identity::providers::provider_from_id;
use crate::logic::prompts::mentions::shift_image_mentions;
use crate::logic::prompts::parts::ComposerQuote;
use crate::logic::prompts::quotes::{append_quote_mentions, quoted_message};

fn wall_clock() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |since| since.as_millis() as i64)
}

impl Composer {
    /// `message` as the queue shows it until the running turn ends.
    pub(super) fn queued(&mut self, message: &OutgoingMessage) -> QueuedMessage {
        QueuedMessage {
            id: self.queued_id(),
            body: message.body.clone(),
            files: message.files.clone(),
            model: message.model.clone(),
            provider: provider_from_id(self.provider).unwrap_or(Provider::Claude),
            queued_at: wall_clock(),
            client_message_id: None,
            compaction: false,
        }
    }
}

impl State {
    /// Reads the open Chat's composer again (a Chat opened), keeping the history of sent prompts.
    pub fn reload_composer(&mut self) {
        let history = std::mem::take(&mut self.composer.history);
        let dismissed = std::mem::take(&mut self.composer.pr_dismissed);
        let follow_ups = self.composer.follow_ups;
        let focused = self.composer.edit.focused;
        let key = self.model.chat.key.clone();
        let side = std::mem::take(&mut self.composer.btw);
        let watch = std::mem::take(&mut self.composer.babysit);
        *self.composer = Composer::load(self.source.as_ref(), &key, self.model.chat.running, history);
        if side.chat.as_deref() == Some(key.as_str()) {
            self.composer.btw = side;
        }
        if watch.chat.as_deref() == Some(key.as_str()) {
            self.composer.babysit = watch;
        }
        self.composer.follow_ups = follow_ups;
        self.composer.pr_dismissed = dismissed;
        self.composer.edit.focused = focused;
        self.dictation_composer_changed();
    }

    /// The prompt changed: typed names become chips (and edited chips text), the menu follows the caret's token, a
    /// history walk ends, the draft is kept.
    pub fn composer_changed(&mut self) {
        let c = &mut self.composer;
        let token = prompt::prompt_token(&c.edit);
        if token.is_some()
            && (c.files.is_empty() || c.skills.is_empty())
            && let Some(scope) = c.chat.as_ref().map(|chat| chat.scope.clone())
        {
            c.read_lists(self.source.as_ref(), &scope);
        }
        let (edit, known) = c.edit_known();
        prompt::rechip(edit, known);
        if c.grown && c.edit.text.is_empty() {
            c.grown = false;
        }
        c.follow_menu();
        if !c.history.shows(&c.prompt()) {
            c.history.reset();
        }
        if c.new_chat.is_none()
            && let Some(chat) = &c.chat
        {
            let _ = ready_now(self.source.save_draft(chat.key.as_str().into(), c.prompt().into()));
        }
        self.dictation_draft_changed();
    }

    /// `chat.sendStay` (⌘Enter): sends as Enter does; staying put only differs in the new-worktree box.
    fn composer_send_stay_key(&self, key: &KeyEvent, tx: &mut Tx) -> bool {
        let context = crate::platform::keys::context(self, true);
        self.host.keymap.command_id(&context, |chord| chord.matches_tx(key, tx)) == Some("chat.sendStay")
    }

    /// A key in the editor before the editor sees it; `true` when the composer took it.
    pub fn composer_key(&mut self, key: &KeyEvent, tx: &mut Tx) -> bool {
        let mods = key.mods;
        let plain = !mods.shift && !mods.alt && !mods.cmd && !mods.ctrl;
        if self.composer_btw_escape(key, tx) {
            return true;
        }
        if let Some((token, rows)) = self.composer.open_menu() {
            match &key.key {
                Key::Up | Key::Down if plain && !rows.is_empty() => {
                    let scope = self.composer.menu_scope(&token);
                    let at = self.composer.menu.step(scope, &rows, key.key == Key::Down);
                    if at == 0 {
                        tx.scroll_to_y(super::menu_view::LIST, 0.0);
                    } else {
                        tx.scroll_into_view_in(super::menu_view::LIST, format!("composer/menu/row/{at}"));
                    }
                    return true;
                }
                Key::Enter | Key::Tab if plain && !rows.is_empty() => {
                    let selected = self.composer.menu.selected(Some(&self.composer.menu_scope(&token)), &rows);
                    self.composer_pick(selected);
                    return true;
                }
                Key::Escape => {
                    self.composer.menu.dismiss(&token);
                    return true;
                }
                _ => {}
            }
        }
        if !plain && self.composer_send_stay_key(key, tx) {
            self.composer_submit(tx);
            return true;
        }
        let c = &mut self.composer;
        match &key.key {
            Key::Tab if plain && c.edit.text.is_empty() && c.suggestion.is_some() => {
                let suggestion = c.suggestion.clone().unwrap_or_default();
                let (edit, known) = c.edit_known();
                prompt::replace_all(edit, &suggestion, known);
                true
            }
            Key::Up if plain && prompt::on_edge_line(&c.edit, true) && (c.edit.text.is_empty() || c.history.walking()) => {
                self.composer_recall(true)
            }
            Key::Down if plain && c.history.walking() && prompt::on_edge_line(&c.edit, false) => self.composer_recall(false),
            Key::Enter if plain => {
                self.composer_submit(tx);
                true
            }
            Key::Escape => self.composer_escape(key, tx),
            _ => false,
        }
    }

    fn composer_recall(&mut self, back: bool) -> bool {
        let c = &mut self.composer;
        let current = c.prompt();
        let Some(recalled) = c.history.step(back, &current) else { return false };
        let (edit, known) = c.edit_known();
        prompt::replace_all(edit, &recalled, known);
        true
    }

    /// A paste into the editor; `true` when the composer handled it (an image, files, or text naming chips).
    pub fn composer_paste(&mut self, content: &ClipboardContent) -> bool {
        if let Some(image) = content.image() {
            let c = &mut self.composer;
            if image.png().is_empty() {
                c.error = Some(ERROR_PASTE.into());
            } else if image.png().len() > MAX_IMAGE_BYTES {
                c.error = Some(ERROR_SIZE.into());
            } else {
                let index = c.known().images as u64 + 1;
                c.attachments.push(Attachment::pasted(index, image.size(), image.png()));
                c.error = None;
                let (edit, known) = c.edit_known();
                prompt::insert_images(edit, &[index], known);
            }
            return true;
        }
        if !content.files().is_empty() {
            self.composer_attach(content.files().to_vec());
            return true;
        }
        self.documents_saw_paste(content.text());
        let c = &mut self.composer;
        let text = content.text();
        let chips = prompt::edit_from(text, c.known()).pills().count();
        if chips == 0 {
            return false;
        }
        let (a, b) = c.edit.range();
        let (edit, known) = c.edit_known();
        prompt::insert_source(edit, a..b, text, known);
        true
    }

    /// Files picked, dropped or pasted: each attaches, and each image is named at the caret.
    pub fn composer_attach(&mut self, paths: Vec<PathBuf>) {
        let c = &mut self.composer;
        let mut indices = Vec::new();
        for path in paths {
            let attachment = Attachment::file(&path);
            if attachment.is_image() {
                if attachment.bytes > MAX_IMAGE_BYTES {
                    c.error = Some(ERROR_SIZE.into());
                    continue;
                }
                indices.push(c.known().images as u64 + 1);
            }
            c.attachments.push(attachment);
            c.error = None;
        }
        let (edit, known) = c.edit_known();
        prompt::insert_images(edit, &indices, known);
    }

    /// Removes attachment `i`; an image's chip goes and the later images renumber.
    pub fn composer_remove_attachment(&mut self, i: usize) {
        let c = &mut self.composer;
        let Some(attachment) = c.attachments.get(i) else { return };
        let index = attachment.is_image().then(|| c.attachments[..=i].iter().filter(|a| a.is_image()).count() as u64);
        c.attachments.remove(i);
        c.error = None;
        if let Some(index) = index {
            let source = shift_image_mentions(&c.prompt(), index);
            let (edit, known) = c.edit_known();
            prompt::rebuild(edit, &source, known);
        }
    }

    /// Inserts the open menu's row `i`.
    pub fn composer_pick(&mut self, i: usize) {
        let c = &mut self.composer;
        let Some((token, rows)) = c.open_menu() else { return };
        let Some(row) = rows.get(i) else { return };
        let (edit, known) = c.edit_known();
        prompt::insert_mention(edit, &token, &row.pick.mention(), known);
        c.follow_menu();
    }

    /// The pointer moved onto the open menu's row `i`.
    pub fn composer_select(&mut self, i: usize) {
        let c = &mut self.composer;
        let Some((token, rows)) = c.open_menu() else { return };
        let scope = c.menu_scope(&token);
        c.menu.select(scope, &rows, i);
    }

    /// Quote (`addQuotes`): the passages join the draft's quotes and their `[Quote #N]` chips go on a new line at
    /// its end, ready for the comment; the prompt takes focus with the caret after them.
    pub fn composer_add_quotes(&mut self, added: Vec<ComposerQuote>, tx: &mut Tx) {
        if added.is_empty() {
            return;
        }
        let c = &mut self.composer;
        let source = append_quote_mentions(&c.prompt(), c.quotes.len(), added.len());
        c.quotes.extend(added);
        let (edit, known) = c.edit_known();
        prompt::replace_all(edit, &source, known);
        self.composer_changed();
        tx.focus(super::editor::INPUT, false);
    }

    /// Enter: sends, steers or queues, as [`super::SendState::enter`] says; nothing to send does nothing.
    pub fn composer_submit(&mut self, _tx: &mut Tx) {
        let action = self.composer.send_state().enter();
        if action != SendAction::Nothing {
            self.composer_send(action);
        }
    }

    /// The send button: Stop while a turn runs with nothing to send, else Enter's action.
    pub fn composer_send_button(&mut self, tx: &mut Tx) {
        match self.composer.send_state().button() {
            SendAction::Stop => self.composer_stop(),
            _ => self.composer_submit(tx),
        }
    }

    /// Stops the open Chat's turn.
    pub fn composer_stop(&mut self) {
        if let Some(chat) = self.composer.chat.clone() {
            let _ = ready_now(self.source.interrupt(chat.scope, chat.id));
            self.composer.running = false;
        }
    }

    pub(crate) fn outgoing(&self, delivery: Delivery) -> OutgoingMessage {
        let c = &self.composer;
        let images = super::attachments::outgoing_images(&c.attachments);
        let files =
            c.attachments.iter().filter(|attachment| !attachment.is_image()).filter_map(|attachment| attachment.path.clone()).collect();
        let quotes: Vec<&str> = c.quotes.iter().map(|quote| quote.text.as_str()).collect();
        OutgoingMessage {
            body: quoted_message(&quotes, &c.prompt()).into(),
            files,
            images,
            provider: c.provider.into(),
            model: c.model.into(),
            effort: c.effort.map(Into::into),
            fast_mode: c.fast,
            ultracode: c.ultracode,
            permission: c.permission,
            delivery,
        }
    }

    pub(crate) fn composer_send(&mut self, action: SendAction) {
        if self.composer_side_question() {
            return;
        }
        let delivery = if action == SendAction::Queue { Delivery::Queue } else { Delivery::Now };
        let message = self.outgoing(delivery);
        let body = message.body.to_string();
        let c = &self.composer;
        let mut unsent = Unsent {
            chat: c.chat.as_ref().map(|chat| chat.key.clone()),
            prompt: c.prompt(),
            attachments: c.attachments.clone(),
            quotes: c.quotes.clone(),
            was_running: c.running,
            ..Unsent::default()
        };
        let answer = if let Some(mut tray) = self.composer.new_chat.take() {
            if let Some(link) = &tray.link {
                let project: std::sync::Arc<str> = crate::data::link_scope(&link.id).into();
                let request = NewChatRequest {
                    computer: LOCAL.into(),
                    project,
                    isolation: crate::data::Isolation::Local,
                    message,
                    github_issue: None,
                    checkout: None,
                };
                unsent.tray = Some(tray);
                self.source.start_chat(request)
            } else {
                let Some(project) = tray.chosen() else {
                    self.composer.new_chat = Some(tray);
                    return;
                };
                let (computer, project) = (project.computer.clone(), project.path.clone());
                let github_issue = tray.issue.take();
                let isolation = if github_issue.is_some() { crate::data::Isolation::Worktree } else { tray.isolation };
                let checkout = if github_issue.is_some() { None } else { tray.checkout() };
                let request = NewChatRequest { computer, project, isolation, message, github_issue, checkout };
                unsent.tray = Some(tray);
                self.source.start_chat(request)
            }
        } else if let Some(chat) = self.composer.chat.clone() {
            let queued = (action == SendAction::Queue).then(|| self.composer.queued(&message));
            unsent.queued = queued.as_ref().map(|entry| entry.id.clone());
            let sent = then(self.source.send_message(chat.scope.clone(), chat.id, message), |()| Ok(None));
            let c = &mut self.composer;
            c.queued.extend(queued);
            if action == SendAction::Send {
                c.running = true;
            }
            let _ = ready_now(self.source.save_draft(chat.key.as_str().into(), "".into()));
            sent
        } else {
            return;
        };
        let c = &mut self.composer;
        c.history.push(&body);
        c.edit.clear();
        c.attachments.clear();
        c.quotes.clear();
        c.error = None;
        c.menu = Default::default();
        self.composer_await(unsent, answer);
    }

    /// Send now on queued message `i`: off the queue and into the running turn, stopping it first when the provider
    /// cannot steer.
    pub fn composer_send_queued(&mut self, i: usize) {
        let Some(chat) = self.composer.chat.clone() else { return };
        if i >= self.composer.queued.len() {
            return;
        }
        let entry = self.composer.queued.remove(i);
        if !catalog::can_steer(self.composer.provider) {
            let _ = ready_now(self.source.interrupt(chat.scope.clone(), chat.id));
        }
        let _ = ready_now(self.source.send_queued_now(chat.scope, chat.id, entry.id));
    }

    /// Removes queued message `i`.
    pub fn composer_remove_queued(&mut self, i: usize) {
        let Some(chat) = self.composer.chat.clone() else { return };
        if i >= self.composer.queued.len() {
            return;
        }
        let entry = self.composer.queued.remove(i);
        let _ = ready_now(self.source.remove_queued(chat.scope, chat.id, entry.id));
    }

    /// New Chat (⌘N, the top bar's button): the tray, on the open Chat's Project, with the prompt focused.
    pub fn composer_new_chat(&mut self, tx: &mut Tx) {
        self.composer_open_new_chat();
        tx.focus(super::editor::INPUT, true);
    }

    /// Whether the composer draws on one row (`useCompactComposer`): Settings › Appearance › Composer is Compact, the
    /// prompt hasn't wrapped and no question takes the prompt's place.
    pub fn composer_one_row(&self) -> bool {
        self.ap.compact_composer && !self.composer.grown && crate::workspace::chat::transcript::question::asking(self).is_none()
    }

    /// The compact editor's height: past one and a half lines the prompt wrapped, and the tall layout takes over until
    /// the draft is empty. Opening the tall layout gives the same text more room, so the way back is the empty draft.
    pub fn composer_measure(&mut self, height: f32, tx: &mut Tx) {
        let wrapped = height > super::editor::COMPACT_WRAP && !self.composer.edit.text.is_empty();
        if wrapped && !self.composer.grown {
            self.composer.grown = true;
        } else {
            tx.live_only();
        }
    }

    /// An outside press on the new-Chat screen closes the centred suggestions.
    pub fn composer_dismiss_menu(&mut self) {
        if let Some(token) = self.composer.token() {
            self.composer.menu.dismiss(&token);
        }
    }

    /// The tray in place of the open Chat's composer, its prompt empty and focused.
    pub fn composer_open_new_chat(&mut self) {
        let current = self.composer.chat.as_ref().map(|chat: &ChatRef| (chat.scope.computer().to_owned(), project_path(chat)));
        let tray = NewChat::load(self.source.as_ref(), current.as_ref().map(|(computer, path)| (computer.as_str(), path.as_str())));
        let history = std::mem::take(&mut self.composer.history);
        let dismissed = std::mem::take(&mut self.composer.pr_dismissed);
        let mut composer = Composer { history, pr_dismissed: dismissed, ..Composer::default() };
        composer.computers = self.composer.computers.clone();
        if let Some(scope) = self.composer.chat.as_ref().map(|chat| chat.scope.clone()) {
            composer.read_models(self.source.as_ref(), &scope);
        }
        composer.new_chat = Some(tray);
        composer.edit.focused = true;
        *self.composer = composer;
        self.surfaces.close();
        self.dock.close(crate::workspace::dock::PanelKind::Changes);
    }

    /// The open Chat's, or the tray's Project's, computer's model lists read again (a CLI update installed).
    pub fn composer_models_again(&mut self) {
        let chat = self.composer.chat.as_ref().map(|chat| chat.scope.clone());
        let tray = self.composer.new_chat.as_ref().and_then(|tray| tray.projects.get(tray.project));
        let Some(scope) = chat.or_else(|| tray.map(|project| ScopeKey::project(&project.computer, &project.path))) else { return };
        let models = super::models_of(self.source.as_ref(), &scope);
        if models != self.composer.models {
            self.composer.models = models;
        }
    }

    /// Closes the tray, back to the open Chat.
    pub fn composer_close_new_chat(&mut self) {
        self.reload_composer();
    }

    pub fn composer_new_chat_project(&mut self, i: usize) {
        if self.composer.new_chat.as_ref().is_some_and(|tray| tray.link.is_some()) {
            self.composer_link_heading_pick(i);
            return;
        }
        if let Some(tray) = &mut self.composer.new_chat
            && i < tray.projects.len()
        {
            tray.project = i;
            tray.read_worktrees(self.source.as_ref());
        }
    }

    pub fn composer_new_chat_computer(&mut self, computer: &str) {
        if let Some(tray) = &mut self.composer.new_chat {
            tray.choose_computer(computer);
            tray.read_worktrees(self.source.as_ref());
        }
    }
}

/// The Project path inside a Chat's scope key, without its computer.
fn project_path(chat: &ChatRef) -> String {
    let key = chat.scope.as_str();
    key.split_once('|').map_or(key, |(_, path)| path).to_owned()
}
