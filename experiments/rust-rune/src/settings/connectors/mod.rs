//! Settings › Connectors (`settings/ConnectorsSettings.tsx`): the computer's Connectors with their drawer and Add
//! connector sheet, and a switch to the MCP servers each account loads plus Milagre's own MCP.

pub mod actions;
pub mod catalog;
pub mod copy;
pub mod drawer;
pub mod fields;
pub mod grants;
pub mod linear;
pub mod local;
pub mod mcp;
pub mod setup;
pub mod sheet;
pub mod view;

#[cfg(test)]
mod tests;

use rune::{El, TextEdit};
use serde_json::{Value, json};

use super::nav::Section;
use crate::app::State;
use crate::data::LOCAL;
use crate::theme::Look;
use crate::ui::overlay::Layer;

/// Which half of the page shows.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Tab {
    #[default]
    Connectors,
    Mcp,
}

/// A provider Account a connector can reach (`mcp:accounts`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Account {
    pub provider: String,
    pub account_id: String,
    pub label: String,
}

impl Account {
    fn of(v: &Value) -> Option<Account> {
        Some(Account {
            provider: v.get("provider")?.as_str()?.into(),
            account_id: v.get("accountId")?.as_str()?.into(),
            label: str_of(v, "label"),
        })
    }

    /// `provider:accountId`, the key `off` lists.
    pub fn key(&self) -> String {
        format!("{}:{}", self.provider, self.account_id)
    }
}

/// One of the Email connector's mailboxes.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Mailbox {
    pub address: String,
    pub host: String,
    pub port: u64,
}

/// A group a connector's access is chosen by: the connector, or one of its Linear workspaces or mailboxes.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct AccessGroup {
    pub id: Option<String>,
    pub name: String,
    pub off: Vec<String>,
}

/// A connector as `connectors:list` sends it (`ConnectorSummary`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Connector {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub url: String,
    pub command: Option<String>,
    pub args: Vec<String>,
    pub workspaces: Vec<String>,
    pub mailboxes: Vec<Mailbox>,
    pub workspace_access: Vec<AccessGroup>,
    pub client_id: Option<String>,
    pub headers: Vec<String>,
    pub env: Vec<String>,
    pub off: Vec<String>,
    pub state: String,
    pub problem: Option<String>,
    pub tools: Option<u64>,
}

fn str_of(v: &Value, key: &str) -> String {
    v.get(key).and_then(Value::as_str).unwrap_or_default().to_string()
}

fn strings(v: &Value, key: &str) -> Vec<String> {
    v.get(key).and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).map(str::to_string).collect()
}

impl Connector {
    fn of(v: &Value) -> Option<Connector> {
        Some(Connector {
            id: v.get("id")?.as_str()?.into(),
            name: str_of(v, "name"),
            kind: v.get("kind").and_then(Value::as_str).unwrap_or("url").into(),
            url: str_of(v, "url"),
            command: v.get("command").and_then(Value::as_str).map(str::to_string),
            args: strings(v, "args"),
            workspaces: strings(v, "workspaces"),
            mailboxes: v
                .get("mailboxes")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .map(|m| Mailbox {
                    address: str_of(m, "address"),
                    host: str_of(m, "host"),
                    port: m.get("port").and_then(Value::as_u64).unwrap_or(993),
                })
                .collect(),
            workspace_access: v
                .get("workspaceAccess")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .map(|g| AccessGroup { id: Some(str_of(g, "id")), name: str_of(g, "name"), off: strings(g, "off") })
                .collect(),
            client_id: v.get("clientId").and_then(Value::as_str).map(str::to_string),
            headers: strings(v, "headers"),
            env: strings(v, "env"),
            off: strings(v, "off"),
            state: str_of(v, "state"),
            problem: v.get("problem").and_then(Value::as_str).map(str::to_string),
            tools: v.get("tools").and_then(Value::as_u64),
        })
    }

    pub fn built_in(&self) -> bool {
        self.kind == "linear" || self.kind == "email"
    }

    pub fn needs_you(&self) -> bool {
        self.state == "needs-sign-in" || self.state == "needs-app"
    }

    /// Whether the account `key` may use this connector.
    pub fn allows(off: &[String], key: &str) -> bool {
        !off.iter().any(|k| k == key)
    }

    /// `connectorAccessGroups`: its workspaces' or mailboxes' groups, else the connector itself.
    pub fn groups(&self) -> Vec<AccessGroup> {
        if self.workspace_access.is_empty() {
            vec![AccessGroup { id: None, name: self.name.clone(), off: self.off.clone() }]
        } else {
            self.workspace_access.clone()
        }
    }
}

/// An Everywhere server with an address that can become a connector.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Movable {
    pub name: String,
    pub url: String,
}

/// What the Add connector sheet shows.
#[derive(Clone, Debug, PartialEq)]
pub enum Sheet {
    Gallery,
    /// A preset's setup by id, or the custom connector's when `None`.
    Setup(Option<String>),
}

/// A name and a masked value, for headers and environment variables.
#[derive(Clone, Debug, Default)]
pub struct Pair {
    pub key: TextEdit,
    pub value: TextEdit,
}

impl Pair {
    pub fn empty() -> Pair {
        Pair { key: TextEdit::default(), value: TextEdit::new("").secure() }
    }
}

/// The Add connector form: every field a preset or a custom connector may ask for. Secrets stay masked.
#[derive(Clone, Debug)]
pub struct Setup {
    pub name: TextEdit,
    pub token: TextEdit,
    pub client_id: TextEdit,
    pub client_secret: TextEdit,
    pub region: Option<String>,
    pub env: Vec<(String, TextEdit)>,
    pub command_kind: bool,
    pub url: TextEdit,
    pub command: TextEdit,
    pub args: TextEdit,
    pub pairs: Vec<Pair>,
    pub extras_open: bool,
    pub linear_mcp: bool,
    pub address: TextEdit,
    pub password: TextEdit,
    pub host: TextEdit,
    pub port: TextEdit,
    pub server_open: bool,
    pub copied: bool,
    pub error: Option<String>,
}

impl Default for Setup {
    fn default() -> Setup {
        Setup {
            name: TextEdit::default(),
            token: TextEdit::new("").secure(),
            client_id: TextEdit::default(),
            client_secret: TextEdit::new("").secure(),
            region: None,
            env: Vec::new(),
            command_kind: false,
            url: TextEdit::default(),
            command: TextEdit::default(),
            args: TextEdit::default(),
            pairs: vec![Pair::empty()],
            extras_open: false,
            linear_mcp: false,
            address: TextEdit::default(),
            password: TextEdit::new("").secure(),
            host: TextEdit::default(),
            port: TextEdit::default(),
            server_open: false,
            copied: false,
            error: None,
        }
    }
}

/// The Edit sheet's form (`ConnectorEditSheet.tsx`).
#[derive(Clone, Debug, Default)]
pub struct Edit {
    pub id: String,
    pub name: TextEdit,
    pub client_id: TextEdit,
    pub client_secret: TextEdit,
    pub command: TextEdit,
    pub args: TextEdit,
    pub error: Option<String>,
}

/// The page's state, read when it opens.
#[derive(Clone, Debug, Default)]
pub struct Model {
    pub tab: Option<Tab>,
    pub connectors: Option<Vec<Connector>>,
    pub accounts: Vec<Account>,
    pub movable: Vec<Movable>,
    pub moved: Vec<String>,
    pub signing_in: Option<String>,
    pub error: Option<String>,
    pub open: Option<String>,
    pub linear_dismissed: bool,
    pub confirming_remove: bool,
    pub sheet: Option<Sheet>,
    pub category: Option<String>,
    pub query: TextEdit,
    pub setup: Setup,
    pub edit: Option<Edit>,
    pub linear: linear::Model,
    pub mcp: mcp::Model,
    pub local: local::Model,
}

impl Model {
    pub fn find(&self, id: &str) -> Option<&Connector> {
        self.connectors.as_ref()?.iter().find(|c| c.id == id)
    }
}

/// `connectors:*` and the rest go to this computer's host.
fn request(
    s: &mut State,
    slot: impl Into<String>,
    method: &str,
    args: Value,
    then: impl FnOnce(&mut State, anyhow::Result<Value>) + 'static,
) {
    s.settings_request(slot, LOCAL, method, args, then);
}

/// Reads the Connectors list, the accounts, and the servers that can move here (`useConnectors.refresh`), each
/// landing as it answers. A failed list shows in the page's error; the rest read as empty.
pub fn read(s: &mut State) {
    request(s, "connectors/list", "connectors:list", json!([]), |s, list| {
        let model = &mut s.settings.pages.connectors;
        match list {
            Ok(list) => {
                model.connectors = Some(list.as_array().into_iter().flatten().filter_map(Connector::of).collect());
                model.error = None;
            }
            Err(e) => model.error = Some(e.to_string()),
        }
    });
    request(s, "connectors/accounts", "mcp:accounts", json!([]), |s, accounts| {
        let accounts = accounts.unwrap_or_default();
        s.settings.pages.connectors.accounts = accounts.as_array().into_iter().flatten().filter_map(Account::of).collect();
    });
    request(s, "connectors/movable", "connectors:movable", json!([]), |s, movable| {
        let movable = movable.unwrap_or_default();
        s.settings.pages.connectors.movable =
            movable.as_array().into_iter().flatten().map(|m| Movable { name: str_of(m, "name"), url: str_of(m, "url") }).collect();
    });
    request(s, "connectors/moved", "connectors:moved", json!([]), |s, moved| {
        let moved = moved.unwrap_or_default();
        s.settings.pages.connectors.moved = moved.as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_string).collect();
    });
}

/// The tab showing: the one picked, else the MCP servers when search landed on one of theirs.
pub fn tab(s: &State) -> Tab {
    s.settings.pages.connectors.tab.unwrap_or_else(|| {
        if s.settings.highlight.as_deref().is_some_and(|h| copy::MCP_TITLES.contains(&h)) { Tab::Mcp } else { Tab::Connectors }
    })
}

/// Reads the page's data into the window's settings.
pub fn load(s: &mut State) {
    s.settings.pages.connectors = Model::default();
    read(s);
    linear::read(s);
    if tab(s) == Tab::Mcp {
        mcp::read(s);
        local::read(s);
    }
}

pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    view::page(s, look, layer)
}

/// The page as its snapshot scene shows it.
pub fn scene(s: &mut State) {
    s.open_settings(Some(Section::Mcp));
    s.settings.query.focused = false;
}

/// The Linear drawer open.
pub fn scene_drawer(s: &mut State) {
    scene(s);
    s.connectors_open("linear");
}

/// Add connector's gallery.
pub fn scene_gallery(s: &mut State) {
    scene(s);
    s.connectors_add(None);
}

/// Add connector on a token preset, with a fake token typed (drawn masked).
pub fn scene_setup(s: &mut State) {
    scene(s);
    s.connectors_add(Some("github".into()));
    let setup = &mut s.settings.pages.connectors.setup;
    setup.token = TextEdit::new("fixture-token-0000").secure();
}

/// The MCP servers tab with Milagre MCP.
pub fn scene_mcp(s: &mut State) {
    scene(s);
    s.connectors_tab(Tab::Mcp);
}

/// No connectors yet.
pub fn scene_empty(s: &mut State) {
    scene(s);
    let model = &mut s.settings.pages.connectors;
    model.connectors = Some(Vec::new());
    model.movable.clear();
    model.moved.clear();
}
