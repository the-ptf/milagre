//! Settings › Models (`settings/ModelsSettings.tsx`, `ContextSettings.tsx`): what new Chats start with, the context
//! controls and how agents reply.

pub mod context;

#[cfg(test)]
mod tests;

use rune::{El, TextEdit, col};

use super::nav::Section;
use super::rows::{Opt, choice_group, group, page_title, select_opts, select_w, setting};
use crate::app::State;
use crate::data::{Polled, ScopeKey, poll_once};
use crate::icons::{self, IconSize};
use crate::logic::copy::model_copy::{PermissionIcon, PermissionMode, effort_copy};
use crate::theme::Look;
use crate::ui::overlay::Layer;
use crate::workspace::chat::composer::catalog::{self, ModelOption, PROVIDERS, provider_name};
use context::{Handle, Preview, Values};

/// What the page shows, read when it opens.
#[derive(Clone, Debug, Default)]
pub struct Model {
    /// This computer's models over the catalog (`mergeModels`).
    pub models: Vec<ModelOption>,
    /// The host's context settings; `None` until read.
    pub host: Option<Values>,
    /// Why reading or saving them failed.
    pub error: Option<String>,
    pub preview: Preview,
    /// The thresholds while a marker is dragged, saved when it lets go.
    pub draft: Option<Values>,
    pub dragging: Option<Handle>,
    /// The two percentage fields: the button's, then automatic compaction's.
    pub fields: [TextEdit; 2],
}

/// Reads the page's data into the window's settings.
pub fn load(s: &mut State) {
    let reports = match poll_once(s.source.models(ScopeKey("".into()))) {
        Polled::Ready(Ok(reports)) => reports,
        _ => Default::default(),
    };
    let preview = s.settings.pages.models.preview;
    s.settings.pages.models =
        Model { models: catalog::merge(&reports), preview, fields: context::fields(Values::default()), ..Model::default() };
    s.settings_request("models/read", crate::data::LOCAL, "context:settings:read", serde_json::json!([]), |s, answer| {
        let page = &mut s.settings.pages.models;
        match answer {
            Ok(value) => {
                let values = Values::read(&value);
                page.host = Some(values);
                page.fields = context::fields(values);
            }
            Err(_) => page.error = Some("Could not read context settings.".into()),
        }
    });
}

/// The slot of a save of the context settings, which disables the card while it runs (`saving`).
pub const SAVE: &str = "models/save";

/// `providerForId`: the provider a model id belongs to when the list doesn't name it.
pub fn provider_for_id(id: &str) -> &'static str {
    if id.starts_with("kiro:") {
        "kiro"
    } else if id.starts_with("grok:") {
        "grok"
    } else if id.starts_with("opencode:") {
        "opencode"
    } else if id.starts_with("pi:") || id.starts_with("ollama:") {
        "pi"
    } else if id.starts_with("gemini") || id.starts_with("antigravity:") {
        "antigravity"
    } else if id.starts_with("claude") {
        "claude"
    } else {
        "codex"
    }
}

/// `resolveModel(models, id, providerForId(id))`: the model `id` names, else its provider's first.
pub fn resolve_model<'a>(models: &'a [ModelOption], id: &str) -> &'a ModelOption {
    catalog::find(models, id).unwrap_or_else(|| catalog::recommended(models, provider_for_id(id)))
}

fn permission_glyph(look: Look, mode: PermissionMode) -> El {
    let presentation = mode.presentation();
    let icon = match presentation.icon {
        PermissionIcon::Shield => &icons::SHIELD_01,
        PermissionIcon::SecurityCheck => &icons::SECURITY_CHECK,
        PermissionIcon::ShieldAlert => &icons::SHIELD_ALERT,
    };
    icons::glyph(icon, IconSize::S14, if mode == PermissionMode::Full { look.t.orange_ink } else { look.t.ink2 })
}

/// `newChatEffortLabel`: what a new Chat on `model` runs at, after the name: "Ultra" with Ultracode on, else the effort.
/// The open new-Chat tray's own choice counts while it is on that model; otherwise the model's default effort.
pub fn new_chat_effort_label(s: &State, model: Option<&ModelOption>) -> Option<String> {
    let model = model?;
    let c = &s.composer;
    let tray = c.new_chat.is_some() && c.model == model.id && c.provider == model.provider;
    if model.ultracode && tray && c.ultracode {
        return Some("Ultra".into());
    }
    let wanted = if tray { c.effort } else { None };
    catalog::effort_for(model, wanted).map(|level| effort_copy(level).name)
}

fn default_model(s: &State, look: Look, layer: &mut Layer) -> El {
    let models = &s.settings.pages.models.models;
    let chosen = resolve_model(models, &s.settings.store.default_model_id).id;
    let ordered: Vec<&ModelOption> = PROVIDERS.iter().flat_map(|provider| catalog::models_of(models, provider)).collect();
    let selected = ordered.iter().position(|model| model.id == chosen).unwrap_or(0);
    let ids: Vec<&'static str> = ordered.iter().map(|model| model.id).collect();
    let effort = new_chat_effort_label(s, ordered.get(selected).copied());
    let options = ordered
        .iter()
        .enumerate()
        .map(|(i, model)| Opt {
            group: Some(provider_name(model.provider)),
            lead: Some(catalog::logo(model.provider, 14.0, look.t.ink)),
            suffix: effort.clone().filter(|_| i == selected),
            ..Opt::new(model.name)
        })
        .collect();
    select_opts(look, s, "settings/default-model", "Default model", options, selected, 280.0, layer, move |s, i, _| {
        let id = ids[i].to_string();
        s.settings_change(|store| store.default_model_id = id);
    })
}

fn default_permission(s: &State, look: Look, layer: &mut Layer) -> El {
    let selected = PermissionMode::ALL.iter().position(|mode| mode.id() == s.settings.store.default_permission_mode).unwrap_or(0);
    let options = PermissionMode::ALL
        .into_iter()
        .map(|mode| Opt { description: Some(mode.description().into()), lead: Some(permission_glyph(look, mode)), ..Opt::new(mode.name()) })
        .collect();
    select_opts(look, s, "settings/default-permission", "Default permission", options, selected, 340.0, layer, |s, i, _| {
        let mode = PermissionMode::ALL[i].id().to_string();
        s.settings_change(|store| store.default_permission_mode = mode);
    })
}

/// `ClaudeReplies`.
pub const CLAUDE_REPLIES: [(&str, &str); 2] = [("concise", "Concise"), ("normal", "Normal")];

pub const NEW_CHAT_HINT: &str = "Used for new chats; remembers your last selection";

pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    let store = &s.settings.store;
    let model = default_model(s, look, layer);
    let permission = default_permission(s, look, layer);
    let card = context::card(s, look, layer);
    let replies = CLAUDE_REPLIES.iter().position(|(id, _)| *id == store.claude_replies).unwrap_or(0);
    let labels: Vec<&str> = CLAUDE_REPLIES.iter().map(|(_, label)| *label).collect();
    let claude = select_w(look, s, "settings/claude-replies", "Claude replies", &labels, replies, 240.0, layer, |s, i, _| {
        s.settings_change(|store| store.claude_replies = CLAUDE_REPLIES[i].0.into());
    });
    col()
        .w_full()
        .child(page_title(look, "Models"))
        .child(group(
            look,
            s,
            Some("New chats"),
            None,
            vec![
                setting(look, s, "Default model", Some(NEW_CHAT_HINT), model),
                setting(look, s, "Default permission", Some(NEW_CHAT_HINT), permission),
            ],
        ))
        .child(choice_group(look, s, "Context", card))
        .child(group(look, s, Some("Replies"), None, vec![setting(look, s, "Claude replies", None, claude)]))
}

/// The page as its snapshot scene shows it.
pub fn scene(s: &mut State) {
    crate::settings::scenes::open(s, Section::Models);
}

/// The page with the thresholds close together and a running turn previewed.
pub fn scene_context(s: &mut State) {
    scene(s);
    s.context_save(serde_json::json!({ "buttonThreshold": 78, "autoThreshold": 86 }));
    s.settings.pages.models.preview = Preview::Running;
}

/// The page when the host couldn't read the context settings.
pub fn scene_error(s: &mut State) {
    let _ = s.settings_call(crate::data::LOCAL, "fixture:fail", serde_json::json!(["context:settings:read"]));
    scene(s);
}

impl State {
    /// Saves `patch` to the host's context settings and shows what it kept; a failure says why.
    pub fn context_save(&mut self, patch: serde_json::Value) {
        self.settings.pages.models.error = None;
        self.settings_request(SAVE, crate::data::LOCAL, "context:settings:save", serde_json::json!([patch]), |s, answer| {
            let page = &mut s.settings.pages.models;
            match answer {
                Ok(value) => {
                    let values = Values::read(&value);
                    page.host = Some(values);
                    page.fields = context::fields(values);
                }
                Err(error) => {
                    let message = error.to_string();
                    page.error = Some(if message.is_empty() { "Could not save context settings.".into() } else { message });
                }
            }
        });
    }
}
