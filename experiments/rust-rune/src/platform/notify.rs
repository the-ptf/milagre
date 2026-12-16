//! System notifications for Chats that need the person and the Dock badge, after `AttentionNotifier`
//! (`apps/desktop/electron/notifications.cjs`). The words come from `logic::activity::attention`.
//!
//! [`Notifier`] is the state: which requests are open, which Chats are unread, which finished turns wait for the
//! window to say whether to tell. What it posts, takes back and badges goes to a [`Sink`]: [`SystemSink`] is
//! `rune-notify` and the Dock tile, [`MemorySink`] records for tests and scenes. A click on a notification opens its
//! Chat ([`install_clicks`]).
//!
//! Not here yet: the notification schedule (`notification-schedule.mjs`, quiet hours) is a flag the caller sets,
//! [`NotifySettings::quiet`]; a custom chime is handed to [`Sink::chime`], which has no player.

use std::collections::{BTreeMap, HashMap, HashSet};

use crate::logic::activity::attention::{completion_notice, notification_text};

const MAX_TITLE: usize = 120;
const MAX_COMPLETED: usize = 100;
/// The user-info key a posted notification carries its Chat under.
pub const CHAT_INFO: &str = "chat";

/// What the window tells the notifier about a Chat, from the host's run events.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ChatEvent {
    TurnStarted,
    TurnCancelled,
    /// The turn ended; `body` is its last words.
    TurnEnded {
        failed: bool,
        body: String,
    },
    /// An approval or a question waits on the person.
    Request {
        id: String,
    },
    /// That approval or question was answered.
    Resolved {
        id: String,
    },
}

/// One notification to post.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Posted {
    pub id: String,
    pub chat: String,
    pub title: String,
    pub body: String,
    /// A custom chime plays instead of the system sound.
    pub silent: bool,
}

/// Where the notifier's effects go.
pub trait Sink {
    /// Shows `notice`; false when the system can't (no bundle, background mode).
    fn post(&mut self, notice: &Posted) -> bool;
    /// Takes a posted notification back out of Notification Center.
    fn remove(&mut self, id: &str);
    /// The Dock badge: a count, 0 for none.
    fn badge(&mut self, count: u32);
    /// Plays one of the app's chimes, by name.
    fn chime(&mut self, chime: &str);
}

/// Settings › Notifications.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NotifySettings {
    pub notify_on_completion: bool,
    pub show_dock_badge: bool,
    /// `system` or a chime's name.
    pub chime: String,
    /// The schedule says not now.
    pub quiet: bool,
}

impl Default for NotifySettings {
    fn default() -> Self {
        Self { notify_on_completion: true, show_dock_badge: true, chime: "system".into(), quiet: false }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct Completion {
    failed: bool,
    body: String,
}

/// The notifier's state. Every method that changes what the badge counts updates it through the sink.
#[derive(Debug, Default)]
pub struct Notifier {
    pub settings: NotifySettings,
    unread: HashSet<String>,
    hidden: HashSet<String>,
    open: BTreeMap<(String, String), Option<String>>,
    completed: HashMap<String, Completion>,
    completed_order: Vec<String>,
    asked: HashMap<String, Option<String>>,
    completion_posted: HashMap<String, String>,
    active_chat: Option<String>,
    next_id: u64,
    badge: u32,
}

fn capped(value: &str, max: usize) -> String {
    let text = value.trim();
    if text.chars().count() > max { format!("{}…", text.chars().take(max - 1).collect::<String>()) } else { text.to_string() }
}

impl Notifier {
    /// `notification:state`: the window's open Chat and a Project's unread Chats (only that Project's are replaced),
    /// with the settings. A completion notice for a Chat no longer unread is taken back.
    pub fn sync(&mut self, project_path: Option<&str>, active_chat: Option<&str>, unread: &[String], sink: &mut dyn Sink) {
        self.active_chat = active_chat.map(str::to_string);
        if let Some(project) = project_path {
            let prefix = format!("{project}#");
            self.unread.retain(|id| !id.starts_with(&prefix));
            self.unread.extend(unread.iter().filter(|id| id.starts_with(&prefix)).cloned());
            let stale: Vec<String> =
                self.completion_posted.keys().filter(|id| id.starts_with(&prefix) && !self.unread.contains(*id)).cloned().collect();
            for chat in stale {
                if let Some(id) = self.completion_posted.remove(&chat) {
                    sink.remove(&id);
                }
            }
        }
        self.update_badge(sink);
    }

    /// Hidden Chats never notify or count.
    pub fn set_hidden(&mut self, hidden: impl IntoIterator<Item = String>, sink: &mut dyn Sink) {
        self.hidden = hidden.into_iter().collect();
        self.update_badge(sink);
    }

    pub fn badge_count(&self) -> u32 {
        self.badge
    }

    fn update_badge(&mut self, sink: &mut dyn Sink) {
        let mut chats: HashSet<&str> = self.unread.iter().map(String::as_str).filter(|c| !self.hidden.contains(*c)).collect();
        chats.extend(self.open.keys().map(|(chat, _)| chat.as_str()).filter(|c| !self.hidden.contains(*c)));
        let count = if self.settings.show_dock_badge { chats.len() as u32 } else { 0 };
        if count != self.badge {
            self.badge = count;
            sink.badge(count);
        }
    }

    fn close(&mut self, key: &(String, String), sink: &mut dyn Sink) {
        if let Some(Some(id)) = self.open.remove(key) {
            sink.remove(&id);
        }
    }

    fn post(&mut self, chat: &str, title: String, body: String, sink: &mut dyn Sink) -> Option<String> {
        self.next_id += 1;
        let custom = self.settings.chime != "system";
        let notice = Posted { id: format!("milagre-{}", self.next_id), chat: chat.to_string(), title, body, silent: custom };
        if !sink.post(&notice) {
            return None;
        }
        if custom {
            sink.chime(&self.settings.chime);
        }
        Some(notice.id)
    }

    /// A run event for `chat`.
    pub fn observe(&mut self, chat: &str, event: &ChatEvent, sink: &mut dyn Sink) {
        match event {
            ChatEvent::TurnStarted | ChatEvent::TurnCancelled => {
                self.completed.remove(chat);
                self.asked.remove(chat);
            }
            ChatEvent::TurnEnded { failed, body } => {
                let result = Completion { failed: *failed, body: body.clone() };
                match self.asked.remove(chat) {
                    Some(title) => {
                        if self.settings.notify_on_completion {
                            self.show_completion(chat, title.as_deref(), &result, false, sink);
                        }
                    }
                    None => {
                        self.completed_order.retain(|c| c != chat);
                        self.completed_order.push(chat.to_string());
                        self.completed.insert(chat.to_string(), result);
                        if self.completed_order.len() > MAX_COMPLETED {
                            let oldest = self.completed_order.remove(0);
                            self.completed.remove(&oldest);
                        }
                    }
                }
            }
            ChatEvent::Request { id } => {
                self.open.entry((chat.to_string(), id.clone())).or_insert(None);
            }
            ChatEvent::Resolved { id } => self.close(&(chat.to_string(), id.clone()), sink),
        }
        if matches!(event, ChatEvent::TurnEnded { .. } | ChatEvent::TurnCancelled) {
            let keys: Vec<_> = self.open.keys().filter(|(c, _)| c == chat).cloned().collect();
            for key in keys {
                self.close(&key, sink);
            }
        }
        self.update_badge(sink);
    }

    /// `notification:attention`: tells about an open request, once, while the app isn't in front.
    pub fn notify(&mut self, chat: &str, request: &str, title: &str, body: &str, app_focused: bool, sink: &mut dyn Sink) -> bool {
        let key = (chat.to_string(), request.to_string());
        let waiting = matches!(self.open.get(&key), Some(None));
        if !waiting || self.hidden.contains(chat) || app_focused || self.settings.quiet {
            return false;
        }
        let title = Some(capped(title, MAX_TITLE)).filter(|t| !t.is_empty()).unwrap_or_else(|| "Milagre".into());
        let Some(id) = self.post(chat, title, notification_text(Some(body), false), sink) else { return false };
        self.open.insert(key, Some(id));
        true
    }

    /// `notification:completed`: the window asks to tell about `chat`'s finished turn. A turn still running in the
    /// background is remembered and told when it ends.
    pub fn notify_completion(
        &mut self,
        chat: &str,
        title: Option<&str>,
        running_in_background: bool,
        app_focused: bool,
        sink: &mut dyn Sink,
    ) -> bool {
        let result = self.completed.remove(chat);
        self.completed_order.retain(|c| c != chat);
        if result.is_none() && running_in_background {
            self.asked.insert(chat.to_string(), title.map(str::to_string));
        }
        match result {
            Some(result) if self.settings.notify_on_completion => self.show_completion(chat, title, &result, app_focused, sink),
            _ => false,
        }
    }

    fn show_completion(&mut self, chat: &str, title: Option<&str>, result: &Completion, app_focused: bool, sink: &mut dyn Sink) -> bool {
        if self.hidden.contains(chat) || self.settings.quiet || (app_focused && self.active_chat.as_deref() == Some(chat)) {
            return false;
        }
        let notice = completion_notice(title, result.failed, &result.body);
        if let Some(previous) = self.completion_posted.remove(chat) {
            sink.remove(&previous);
        }
        let Some(id) = self.post(chat, capped(&notice.title, MAX_TITLE), notice.body, sink) else { return false };
        self.completion_posted.insert(chat.to_string(), id);
        true
    }
}

/// What a sink saw, in order.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct MemorySink {
    pub posted: Vec<Posted>,
    pub removed: Vec<String>,
    pub badges: Vec<u32>,
    pub chimes: Vec<String>,
}

impl Sink for MemorySink {
    fn post(&mut self, notice: &Posted) -> bool {
        self.posted.push(notice.clone());
        true
    }
    fn remove(&mut self, id: &str) {
        self.removed.push(id.to_string());
    }
    fn badge(&mut self, count: u32) {
        self.badges.push(count);
    }
    fn chime(&mut self, chime: &str) {
        self.chimes.push(chime.to_string());
    }
}

/// The system's Notification Center and Dock tile. Quiet in background mode and outside a bundle.
#[derive(Clone, Copy, Debug, Default)]
pub struct SystemSink;

impl Sink for SystemSink {
    fn post(&mut self, notice: &Posted) -> bool {
        if super::background() {
            return false;
        }
        let posted = rune_notify::Notification::new(&notice.id, &notice.title)
            .body(&notice.body)
            .info(CHAT_INFO, &notice.chat)
            .sound(!notice.silent);
        rune_notify::post(&posted)
    }
    fn remove(&mut self, id: &str) {
        rune_notify::remove(&[id]);
    }
    fn badge(&mut self, count: u32) {
        if super::background() {
            return;
        }
        let description = match count {
            0 => String::new(),
            1 => "1 Chat needs you".to_string(),
            n => format!("{n} Chats need you"),
        };
        super::window::with(|window| window.set_taskbar(rune::Taskbar::new().badge(count, description)));
    }
    fn chime(&mut self, _chime: &str) {}
}

/// Sends clicks on the app's notifications to the window: the Chat they name opens and the window comes forward.
pub fn install_clicks(handle: rune::AppHandle<crate::app::State>) {
    if super::background() || !rune_notify::available() {
        return;
    }
    rune_notify::on_click(move |click| {
        let Some(chat) = click.get(CHAT_INFO).map(str::to_string) else { return };
        handle.update(move |s, _| s.open_chat(&chat));
        handle.open();
    });
}
