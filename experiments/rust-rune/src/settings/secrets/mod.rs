//! Settings › Secrets (`settings/SecretsSettings.tsx`, `SecretDialogs.tsx`, `SecretFields.tsx`, `LoginDialogs.tsx`,
//! `SecretSharing.tsx`, `secrets.mjs`): this computer's named secrets and site logins for agents, and the computers
//! they are shared with. Names, hints and scopes only: a value goes in through a masked field and never comes back.

mod actions;
pub mod copy;
mod dialogs;
mod fields;
#[cfg(test)]
mod tests;
mod view;

use rune::TextEdit;
use serde_json::{Value, json};

use super::nav::Section;
use crate::app::State;
use crate::data::LOCAL;

pub use view::page;

/// A saved site login: its origin and username.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Login {
    pub origin: String,
    pub username: String,
}

/// `SecretSummary`: what `secrets:list` says of one secret.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Secret {
    pub name: String,
    pub kind: String,
    pub file_name: Option<String>,
    pub login: Option<Login>,
    /// The value's last four characters, as main shows them.
    pub hint: Option<String>,
    /// `None` for every Project, else the chosen origins.
    pub projects: Option<Vec<String>>,
    pub ambient: bool,
    pub ask_each_use: bool,
    pub unattended: bool,
    pub note: Option<String>,
    pub changed_on: String,
    pub last_used_at: Option<i64>,
}

impl Secret {
    fn of(v: &Value) -> Option<Secret> {
        let s = |k: &str| v.get(k).and_then(Value::as_str).map(str::to_string);
        let projects = match v.get("projects") {
            Some(Value::Array(list)) => Some(list.iter().filter_map(Value::as_str).map(str::to_string).collect()),
            _ => None,
        };
        let login = v.get("login").and_then(|l| {
            Some(Login {
                origin: l.get("origin")?.as_str()?.to_string(),
                username: l.get("username").and_then(Value::as_str).unwrap_or_default().to_string(),
            })
        });
        Some(Secret {
            name: s("name")?,
            kind: s("kind").unwrap_or_else(|| "text".into()),
            file_name: s("fileName"),
            login,
            hint: s("hint"),
            projects,
            ambient: s("delivery").as_deref() == Some("ambient"),
            ask_each_use: v.get("askEachUse").and_then(Value::as_bool).unwrap_or(false),
            unattended: v.get("unattended").and_then(Value::as_bool).unwrap_or(false),
            note: s("note").filter(|n| !n.is_empty()),
            changed_on: s("changedOn").unwrap_or_default(),
            last_used_at: v.get("lastUsedAt").and_then(Value::as_i64),
        })
    }

    pub fn is_login(&self) -> bool {
        self.kind == "login" && self.login.is_some()
    }

    /// `secretTitle`: a login's site and username, else the name.
    pub fn title(&self) -> String {
        match &self.login {
            Some(login) if !login.username.is_empty() => format!("{} · {}", copy::login_host(&login.origin), login.username),
            Some(login) => copy::login_host(&login.origin),
            None => self.name.clone(),
        }
    }
}

/// One use in a secret's log (`SecretUse`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Use {
    pub at: i64,
    pub chat_id: String,
    pub computer: String,
    pub command: Option<String>,
}

/// A computer secrets can be shared with (`secrets:sharing`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Peer {
    pub id: String,
    pub name: String,
    pub shared: bool,
    pub online: bool,
    pub pending_removal: bool,
}

impl Peer {
    fn of(v: &Value) -> Option<Peer> {
        let b = |k: &str| v.get(k).and_then(Value::as_bool).unwrap_or(false);
        Some(Peer {
            id: v.get("id")?.as_str()?.to_string(),
            name: v.get("name").and_then(Value::as_str).unwrap_or_default().to_string(),
            shared: b("shared"),
            online: b("online"),
            pending_removal: b("pendingRemoval"),
        })
    }
}

/// A file picked on this computer: its path and name.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Picked {
    pub path: String,
    pub file_name: String,
}

/// The dialog open over the page.
#[derive(Clone, Debug, PartialEq)]
pub enum Dialog {
    Add,
    AddLogin,
    Replace(String),
    Edit(String),
    Delete(String),
    Log { name: String, uses: Option<Result<Vec<Use>, String>> },
    Import(Picked),
    ImportLogins(Picked),
    Imported { file_name: String, imported: Vec<String>, skipped: Vec<(String, String)> },
    LoginsImported { file_name: String, imported: usize, skipped: Vec<(String, String)>, removed: bool },
}

/// What a dialog is editing. The value field is a secure edit: masked, redacted from `Debug`, wiped on drop.
#[derive(Clone, Debug)]
pub struct Form {
    pub name: TextEdit,
    pub value: TextEdit,
    pub revealed: bool,
    /// The file a File source reads, when the source is a file.
    pub file: Option<Picked>,
    pub file_mode: bool,
    pub note: TextEdit,
    pub site: TextEdit,
    pub username: TextEdit,
    /// `None` for every Project, else the checked origins.
    pub scope: Option<Vec<String>>,
    /// The checked origins kept while All Projects is picked.
    pub last_chosen: Vec<String>,
    pub ambient: bool,
    pub ask_each_use: bool,
    pub unattended: bool,
    pub remove_export: bool,
    pub error: Option<String>,
}

impl Default for Form {
    fn default() -> Self {
        Form {
            name: TextEdit::default(),
            value: TextEdit::new("").secure(),
            revealed: false,
            file: None,
            file_mode: false,
            note: TextEdit::default(),
            site: TextEdit::default(),
            username: TextEdit::default(),
            scope: None,
            last_chosen: Vec::new(),
            ambient: false,
            ask_each_use: false,
            unattended: false,
            remove_export: true,
            error: None,
        }
    }
}

/// What the page shows, read when it opens.
#[derive(Clone, Debug, Default)]
pub struct Model {
    /// `secrets:status`: `None` until it answers or when it failed.
    pub unlocked: Option<bool>,
    /// `None` while it hasn't been read.
    pub secrets: Option<Vec<Secret>>,
    pub error: Option<String>,
    pub sharing: Vec<Peer>,
    pub sharing_error: Option<String>,
    pub dialog: Option<Dialog>,
    pub form: Form,
}

impl Model {
    pub fn plain(&self) -> Vec<&Secret> {
        self.secrets.iter().flatten().filter(|s| s.kind != "login").collect()
    }

    pub fn logins(&self) -> Vec<&Secret> {
        self.secrets.iter().flatten().filter(|s| s.is_login()).collect()
    }

    pub fn find(&self, name: &str) -> Option<&Secret> {
        self.secrets.iter().flatten().find(|s| s.name == name)
    }
}

pub(crate) fn request(
    s: &mut State,
    slot: impl Into<String>,
    method: &str,
    args: Value,
    then: impl FnOnce(&mut State, anyhow::Result<Value>) + 'static,
) {
    s.settings_request(slot, LOCAL, method, args, then);
}

fn vault(s: &mut State, unlocked: Option<bool>, secrets: Vec<Secret>, error: Option<String>) {
    let model = &mut s.settings.pages.secrets;
    model.unlocked = unlocked;
    model.secrets = Some(secrets);
    model.error = error;
}

/// `readVault`: the status, then the list when unlocked; who it's shared with lands on its own.
pub fn read(s: &mut State) {
    request(s, "secrets/status", "secrets:status", json!([]), |s, status| match status {
        Ok(status) if status.get("unlocked").and_then(Value::as_bool).unwrap_or(false) => {
            request(s, "secrets/list", "secrets:list", json!([]), |s, list| match list {
                Ok(list) => vault(s, Some(true), list.as_array().into_iter().flatten().filter_map(Secret::of).collect(), None),
                Err(e) => vault(s, None, Vec::new(), Some(e.to_string())),
            });
        }
        Ok(_) => vault(s, Some(false), Vec::new(), None),
        Err(e) => vault(s, None, Vec::new(), Some(e.to_string())),
    });
    request(s, "secrets/sharing", "secrets:sharing", json!([]), |s, list| {
        let model = &mut s.settings.pages.secrets;
        match list {
            Ok(list) => {
                model.sharing = list.as_array().into_iter().flatten().filter_map(Peer::of).collect();
                model.sharing_error = None;
            }
            Err(e) => {
                model.sharing = Vec::new();
                model.sharing_error = Some(e.to_string());
            }
        }
    });
}

/// Reads the page's data into the window's settings.
pub fn load(s: &mut State) {
    s.settings.pages.secrets.dialog = None;
    read(s);
}

/// The page as its snapshot scene shows it.
pub fn scene(s: &mut State) {
    s.settings.clock = Some(crate::data::fixture::NOW);
    s.open_settings(Some(Section::Secrets));
    s.settings.query.focused = false;
}

/// Add secret open, with a name typed and the value masked.
pub fn scene_add(s: &mut State) {
    scene(s);
    s.secrets_open(Dialog::Add);
    s.settings.pages.secrets.form.name = TextEdit::new("SENTRY_AUTH_TOKEN");
    s.settings.pages.secrets.form.value = TextEdit::new("not-a-real-value-only-bullets-show").secure();
}

/// A secret's recent uses.
pub fn scene_log(s: &mut State) {
    scene(s);
    s.secrets_show_log("NPM_TOKEN");
}

/// The locked vault.
pub fn scene_locked(s: &mut State) {
    scene(s);
    let model = &mut s.settings.pages.secrets;
    model.unlocked = Some(false);
    model.secrets = Some(Vec::new());
}

/// No secrets and no logins yet.
pub fn scene_empty(s: &mut State) {
    scene(s);
    s.settings.pages.secrets.secrets = Some(Vec::new());
}
