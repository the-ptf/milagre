//! What the host asks of the window's Browser panel, as main's process routes it to the renderer: an agent opening a
//! page in a Chat's panel (`browser-panel:open { chatId, url }`, this computer's only, web addresses only), closing
//! one of the panel's pages it was offered (`browser-panel:close-page { chatId, pageId }`), or every page of a Chat
//! (`browser-panel:close-chat-pages { chatId }`). A paired computer's closes come wrapped in `computers:event` and
//! name its Chat by its key here.

use serde_json::Value;

use crate::logic::identity::scopes::qualify_key;

/// How many asks a source keeps for a window that hasn't taken them yet.
pub const KEPT: usize = 64;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PanelAsk {
    Open {
        chat: String,
        url: String,
    },
    /// `page` is the target id the host offered it under (`panel-<browser>:<page id>`).
    ClosePage {
        chat: String,
        page: String,
    },
    CloseChat {
        chat: String,
    },
}

/// The ask a push carries, if it is one.
pub fn panel_ask(channel: &str, payload: &Value) -> Option<PanelAsk> {
    let chat = payload["chatId"].as_str().map(str::to_owned);
    match channel {
        "browser-panel:open" => {
            let url = payload["url"].as_str().filter(|url| web(url))?;
            Some(PanelAsk::Open { chat: chat?, url: url.to_owned() })
        }
        "browser-panel:close-page" => Some(PanelAsk::ClosePage { chat: chat?, page: payload["pageId"].as_str()?.to_owned() }),
        "browser-panel:close-chat-pages" => Some(PanelAsk::CloseChat { chat: chat? }),
        "computers:event" => {
            let computer = payload["computerId"].as_str()?;
            let inner = &payload["payload"];
            let chat = qualify_key(Some(computer), inner["chatId"].as_str()?).ok()?;
            match payload["channel"].as_str()? {
                "browser-panel:close-page" => Some(PanelAsk::ClosePage { chat, page: inner["pageId"].as_str()?.to_owned() }),
                "browser-panel:close-chat-pages" => Some(PanelAsk::CloseChat { chat }),
                _ => None,
            }
        }
        _ => None,
    }
}

fn web(url: &str) -> bool {
    let lower = url.get(..8).unwrap_or(url).to_ascii_lowercase();
    lower.starts_with("http://") || lower.starts_with("https://")
}

/// The asks a source received, numbered from 1, the last [`KEPT`] of them.
#[derive(Clone, Debug, Default)]
pub struct PanelAsks {
    asked: u64,
    kept: std::collections::VecDeque<(u64, PanelAsk)>,
}

impl PanelAsks {
    /// Keeps the ask `channel` carries, if it carries one.
    pub fn saw(&mut self, channel: &str, payload: &Value) {
        let Some(ask) = panel_ask(channel, payload) else { return };
        self.asked += 1;
        self.kept.push_back((self.asked, ask));
        if self.kept.len() > KEPT {
            self.kept.pop_front();
        }
    }

    /// The asks after number `after`, oldest first.
    pub fn after(&self, after: u64) -> Vec<(u64, PanelAsk)> {
        self.kept.iter().filter(|(n, _)| *n > after).cloned().collect()
    }
}
