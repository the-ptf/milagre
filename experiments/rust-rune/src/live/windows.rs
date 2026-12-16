//! Per-Chat message windows: `ChatWindowCache` (`packages/shared/src/chat-window-cache.ts`) and `applyChanges`
//! (`apps/desktop/app/src/lib/chat-messages.ts`).
//!
//! A window is a Chat's last pages of messages, read with `chat:messages [scope, id, { turns: 20 }]`. The open Chat
//! (the reader) keeps its whole window; the others are cut to their last [`TURNS`] turns, and the least recently used
//! go once more than [`MAX_CHATS`] windows or [`MAX_BYTES`] are held. A numbered state event's `MessageChanges` patch
//! every window of its scope in place; a change that can't be placed (its message and the one before it are both
//! missing) reads that window again, and so does a scope's reset (its state was read again).

use std::collections::BTreeSet;

use crate::data::{ChatId, ChatMessage, MessageChanges, MessageId, MessagePage, Role};

/// `TURNS` in `chat-messages.ts`: the turns a window is read and cut to.
pub const TURNS: usize = 20;
/// Windows held at most, besides the reader's.
pub const MAX_CHATS: usize = 8;
/// UTF-16 payload estimate held at most by windows other than the reader's.
pub const MAX_BYTES: usize = 8 * 1024 * 1024;

/// One Chat's window: its messages oldest first, each with its size, whether older ones remain, and the Chat's total.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Window {
    pub messages: Vec<ChatMessage>,
    pub sizes: Vec<usize>,
    pub has_more: bool,
    pub total: usize,
}

impl Window {
    pub fn new(page: MessagePage, sizes: Vec<usize>) -> Window {
        let sizes = if sizes.len() == page.messages.len() { sizes } else { vec![0; page.messages.len()] };
        Window { messages: page.messages, sizes, has_more: page.has_more, total: page.total }
    }

    /// The window as a page.
    pub fn page(&self) -> MessagePage {
        MessagePage { messages: self.messages.clone(), has_more: self.has_more, total: self.total }
    }

    fn bytes(&self) -> usize {
        self.sizes.iter().sum()
    }

    fn tail(mut self, turns: usize) -> Window {
        let mut seen = 0;
        for at in (0..self.messages.len()).rev() {
            if self.messages[at].role == Role::User {
                seen += 1;
                if seen == turns {
                    if at > 0 {
                        self.messages.drain(..at);
                        self.sizes.drain(..at);
                        self.has_more = true;
                    }
                    return self;
                }
            }
        }
        self
    }
}

/// A change the window can't place: only a fresh read knows where its message goes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Unplaced {
    pub message: MessageId,
    pub after: Option<MessageId>,
}

/// `applyChanges`: the window with `changes` (for Chat `chat`) applied; `Ok(None)` when nothing changed.
pub fn apply_changes(current: &Window, chat: ChatId, changes: &MessageChanges, sizes: &[usize]) -> Result<Option<Window>, Unplaced> {
    let removed: BTreeSet<MessageId> = changes.removed.iter().copied().collect();
    let mut next = current.clone();
    if !removed.is_empty() {
        let keep: Vec<bool> = next.messages.iter().map(|message| !removed.contains(&message.id)).collect();
        let mut keep_iter = keep.iter();
        next.messages.retain(|_| *keep_iter.next().unwrap_or(&true));
        let mut keep_iter = keep.iter();
        next.sizes.retain(|_| *keep_iter.next().unwrap_or(&true));
    }
    next.total = current.total.saturating_sub(current.messages.len() - next.messages.len());
    for (ix, (message, after)) in changes.changed.iter().enumerate() {
        if message.chat != chat {
            continue;
        }
        let size = sizes.get(ix).copied().unwrap_or(0);
        if let Some(at) = next.messages.iter().position(|item| item.id == message.id) {
            next.messages[at] = message.clone();
            next.sizes[at] = size;
            continue;
        }
        let before = after.and_then(|after| next.messages.iter().position(|item| item.id == after));
        let first = next.messages.first().map(|message| message.id);
        let before_window = current.has_more && first.is_some_and(|first| after.is_none_or(|after| after < first));
        if before.is_none() && after.is_some() && !before_window {
            return Err(Unplaced { message: message.id, after: *after });
        }
        next.total += 1;
        if before_window && before.is_none() {
            continue;
        }
        let place = before.map_or(0, |at| at + 1);
        next.messages.insert(place, message.clone());
        next.sizes.insert(place, size);
    }
    Ok((next != *current).then_some(next))
}

/// `prependChatPage`: an earlier page in front of the window, only when the window still starts at `before`.
pub fn prepend(current: &Window, before: MessageId, earlier: Window) -> Option<Window> {
    if current.messages.first().map(|message| message.id) != Some(before) {
        return None;
    }
    let known: BTreeSet<MessageId> = current.messages.iter().map(|message| message.id).collect();
    let mut next = Window { has_more: earlier.has_more, total: current.total, ..Window::default() };
    for (message, size) in earlier.messages.into_iter().zip(earlier.sizes) {
        if !known.contains(&message.id) {
            next.messages.push(message);
            next.sizes.push(size);
        }
    }
    next.messages.extend(current.messages.iter().cloned());
    next.sizes.extend(current.sizes.iter().copied());
    Some(next)
}

/// The windows, least recently used first, and the one reader.
#[derive(Debug)]
pub struct Windows {
    windows: Vec<(String, Window)>,
    reader: Option<String>,
    max_chats: usize,
    max_bytes: usize,
    turns: usize,
}

impl Default for Windows {
    fn default() -> Self {
        Windows::with_bounds(MAX_CHATS, MAX_BYTES, TURNS)
    }
}

impl Windows {
    pub fn with_bounds(max_chats: usize, max_bytes: usize, turns: usize) -> Windows {
        Windows { windows: Vec::new(), reader: None, max_chats, max_bytes, turns }
    }

    pub fn get(&self, key: &str) -> Option<&Window> {
        self.windows.iter().find(|(held, _)| held == key).map(|(_, window)| window)
    }

    pub fn keys(&self) -> impl Iterator<Item = &str> {
        self.windows.iter().map(|(key, _)| key.as_str())
    }

    /// The keys of `scope`'s windows (`<scope>#<id>`) with their Chat ids.
    pub fn of_scope(&self, scope: &str) -> Vec<(String, ChatId)> {
        self.keys().filter_map(|key| Some((key.to_owned(), chat_of(scope, key)?))).collect()
    }

    /// Holds `window` for `key` as the most recently used.
    pub fn set(&mut self, key: &str, window: Window) {
        self.windows.retain(|(held, _)| held != key);
        let window = if self.reader.as_deref() == Some(key) { window } else { window.tail(self.turns) };
        self.windows.push((key.to_owned(), window));
        self.prune();
    }

    /// `retain`/`release`: `key` is the Chat on screen now (`None`: none). The previous reader's window is cut.
    pub fn read(&mut self, key: Option<&str>) {
        let previous = std::mem::replace(&mut self.reader, key.map(str::to_owned));
        if let Some(at) = key.and_then(|key| self.windows.iter().position(|(held, _)| held == key)) {
            let entry = self.windows.remove(at);
            self.windows.push(entry);
        }
        if let Some(previous) = previous.filter(|previous| Some(previous.as_str()) != key)
            && let Some(entry) = self.windows.iter_mut().find(|(held, _)| *held == previous)
        {
            entry.1 = std::mem::take(&mut entry.1).tail(self.turns);
        }
        self.prune();
    }

    pub fn reader(&self) -> Option<&str> {
        self.reader.as_deref()
    }

    /// A scope's `MessageChanges` applied to each of its windows; the keys and Chat ids that must be read again.
    pub fn apply(&mut self, scope: &str, changes: &MessageChanges, sizes: &[usize]) -> Vec<(String, ChatId)> {
        let mut again = Vec::new();
        for (key, chat) in self.of_scope(scope) {
            let Some(current) = self.get(&key) else { continue };
            match apply_changes(current, chat, changes, sizes) {
                Ok(Some(next)) => {
                    if let Some(entry) = self.windows.iter_mut().find(|(held, _)| *held == key) {
                        entry.1 = next;
                    }
                }
                Ok(None) => {}
                Err(_) => again.push((key, chat)),
            }
        }
        again
    }

    /// Prepends an earlier page to `key`'s window (load earlier); false when the window moved on meanwhile.
    pub fn prepend(&mut self, key: &str, before: MessageId, earlier: Window) -> bool {
        let Some(entry) = self.windows.iter_mut().find(|(held, _)| held == key) else { return false };
        match prepend(&entry.1, before, earlier) {
            Some(next) => {
                entry.1 = next;
                true
            }
            None => false,
        }
    }

    fn prune(&mut self) {
        let reader = self.reader.clone();
        let inactive = |key: &str| reader.as_deref() != Some(key);
        let mut bytes: usize = self.windows.iter().filter(|(key, _)| inactive(key)).map(|(_, window)| window.bytes()).sum();
        let mut at = 0;
        while at < self.windows.len() {
            if self.windows.len() <= self.max_chats && bytes <= self.max_bytes {
                break;
            }
            if inactive(&self.windows[at].0) {
                bytes -= self.windows[at].1.bytes();
                self.windows.remove(at);
            } else {
                at += 1;
            }
        }
    }
}

/// The Chat id of `key` when it is one of `scope`'s Chats.
pub fn chat_of(scope: &str, key: &str) -> Option<ChatId> {
    key.strip_prefix(scope)?.strip_prefix('#')?.parse().ok()
}
