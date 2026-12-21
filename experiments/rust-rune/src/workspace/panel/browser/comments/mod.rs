//! Comments on Browser pages (`BrowserComments.tsx`): the toolbar's Comment toggle, the Send button and its count, and
//! the flow on the page: click for a pin, hold and drag for a box, a card to write in, drafts sent to the Chat together
//! and kept by the host (`browser-comments:add`, `:list`).
//!
//! A native page covers anything Rune draws over it, so the page itself carries what main draws in an overlay: the
//! picker, the pins and the comment card are scripts ([`scripts`]) run in the page over DevTools ([`drive`]).

mod drive;
pub mod scenes;
mod scripts;
mod shot;
pub mod state;
mod view;

#[cfg(test)]
mod tests;

use serde_json::json;

pub use drive::Comments;
pub use view::{controls, send_button};

use super::showing;
use crate::app::State;
use crate::data::OutgoingImage;
use crate::logic::page_comments::{self, Pending, SEND_AT_ONCE, Saved};
use crate::platform::webview;
use crate::workspace::dock::PanelKind;
use crate::workspace::panel::designs::chat_of;
use drive::{Effect, Want};

fn palette(s: &State) -> scripts::Palette {
    scripts::Palette::of(s.look(s.drawn_dark.get()).t)
}

fn want(s: &State) -> Option<Want> {
    if !showing(s) || !webview::live() {
        return None;
    }
    let chat = s.browser_key()?;
    let tab = s.browser_tab()?;
    (tab.live() && !tab.loading && s.browser.made.contains(&tab.id)).then(|| Want {
        tab: tab.id.clone(),
        chat,
        url: tab.url.clone(),
        title: tab.title.clone(),
    })
}

/// The tooltip's and label's words for the toggle.
pub fn toggle_label(commenting: bool) -> &'static str {
    if commenting { "Stop commenting" } else { "Comment on the page" }
}

/// `sendCommentsLabel`.
pub fn send_label(failed: bool, total: usize) -> String {
    let count = total.min(SEND_AT_ONCE);
    if failed {
        return "Didn't send. Try again".to_owned();
    }
    if total > count {
        return format!("Send the first {count} of {total} comments to the agent. Send again for the rest.");
    }
    format!("Send {} to the agent", if count == 1 { "your comment".to_owned() } else { format!("{count} comments") })
}

impl State {
    /// The Chat whose page comments the panel shows, when the Browser panel is open on one.
    fn comments_chat(&self) -> Option<String> {
        self.dock.is_open(PanelKind::Browser).then(|| self.browser_key()).flatten()
    }

    /// The Comment button: starts or stops pinning on the page.
    pub fn comments_toggle(&mut self) {
        let Some(key) = self.browser_key() else { return };
        let commenting = self.browser.comments.store.chat(&key).commenting;
        self.browser.comments.store.set_commenting(&key, !commenting);
        self.browser.comments.touch();
    }

    /// Show resolved comments, from the Comment button's menu.
    pub fn comments_show_resolved(&mut self, shown: bool) {
        if let Some(key) = self.browser_key() {
            self.browser.comments.store.set_show_resolved(&key, shown);
        }
    }

    /// The Send button: the written drafts go to the Chat in one message, with their captures.
    pub fn comments_send(&mut self) {
        let Some(key) = self.browser_key() else { return };
        if self.browser.comments.sending {
            return;
        }
        let mut out = Vec::new();
        let settled = self.browser.comments.flush_card(&mut out);
        self.browser.outbox.append(&mut out);
        if settled {
            self.comments_send_now(&key);
        }
    }

    fn comments_send_now(&mut self, key: &str) {
        let batch: Vec<Pending> = self
            .browser
            .comments
            .store
            .chat(key)
            .pending
            .into_iter()
            .filter(|pin| !pin.text.trim().is_empty())
            .take(SEND_AT_ONCE)
            .collect();
        if batch.is_empty() {
            return;
        }
        let comments = &mut self.browser.comments;
        comments.sending = true;
        comments.failed = false;
        comments.store.set_commenting(key, false);
        comments.touch();
        let images: Vec<OutgoingImage> = batch
            .iter()
            .filter_map(|comment| comment.shot.as_ref().map(|png| (comment, png)))
            .enumerate()
            .map(|(index, (comment, png))| OutgoingImage {
                index: index as u64 + 1,
                name: format!("page-comment-{}.png", comment.id).into(),
                path: None,
                bytes: png.len(),
                data: Some(png.as_slice().into()),
            })
            .collect();
        let text = page_comments::message(&batch, !images.is_empty());
        if !self.composer_send_with(&text, images) {
            self.comments_failed();
            return;
        }
        let Some((computer, chat_id)) = chat_of(key).map(|(chat, computer)| (computer, chat)) else { return self.comments_failed() };
        let added: Vec<serde_json::Value> = batch
            .iter()
            .map(|comment| {
                json!({ "id": comment.id, "url": comment.url, "title": comment.title, "element": comment.element.to_json(), "text": comment.text })
            })
            .collect();
        let args = json!([{ "chatId": chat_id, "comments": added }]);
        let key = key.to_owned();
        self.settings_request("browser/comments-add", &computer, "browser-comments:add", args, move |s, answer| {
            let comments = &mut s.browser.comments;
            comments.sending = false;
            match answer {
                Ok(value) => {
                    comments.store.add_sent(&key, Saved::list(&value));
                    comments.store.complete_pending(&key, &batch);
                    comments.store.set_commenting(&key, false);
                }
                Err(_) => comments.failed = true,
            }
            comments.touch();
        });
    }

    fn comments_failed(&mut self) {
        let comments = &mut self.browser.comments;
        comments.sending = false;
        comments.failed = true;
        comments.touch();
    }

    fn comments_read(&mut self, key: &str) {
        let Some((chat_id, computer)) = chat_of(key) else { return };
        let key = key.to_owned();
        self.settings_request(
            format!("browser/comments-list/{key}"),
            &computer,
            "browser-comments:list",
            json!([{ "chatId": chat_id }]),
            move |s, answer| {
                if let Ok(value) = answer {
                    s.browser.comments.store.set_sent(&key, Saved::list(&value));
                    s.browser.comments.touch();
                }
            },
        );
    }
}

/// Each frame: the comments the host holds for the open Chat, read when its panel opens and when a turn ends; then
/// the page brought in line with them.
pub fn poll(s: &mut State) -> bool {
    let before = s.browser.comments.store.version;
    if let Some(key) = s.comments_chat() {
        let running = s.composer.running;
        let was = std::mem::replace(&mut s.browser.comments.was_running, running);
        if s.browser.comments.read_key.as_deref() != Some(key.as_str()) || (was && !running) {
            s.browser.comments.read_key = Some(key.clone());
            s.comments_read(&key);
        }
    }
    let wanted = want(s);
    let palette = palette(s);
    let now = crate::data::review::pr::now_ms() as f64;
    let mut out = Vec::new();
    s.browser.comments.reconcile(wanted.as_ref(), &palette, now, &mut out);
    s.browser.outbox.append(&mut out);
    s.browser.comments.store.version != before
}

/// A page's answer to one of the comment scripts.
pub fn answered(s: &mut State, id: &str, token: u64, result: Result<String, String>) {
    let mut out = Vec::new();
    let effect = s.browser.comments.answer(id, token, result, &mut out);
    s.browser.outbox.append(&mut out);
    if effect == Some(Effect::Send)
        && let Some(key) = s.browser_key()
    {
        s.comments_send_now(&key);
    }
}
