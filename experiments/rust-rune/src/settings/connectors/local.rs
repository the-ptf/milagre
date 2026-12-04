//! Milagre MCP (`LocalMcpSettings.tsx`, `local-mcp.ts`): the local apps Milagre can set up to reach its own MCP
//! server, each with the Projects, Designs and Connectors it may use, and custom connections for any other app.

use rune::{El, TextEdit, Tx, col, el, row, text};
use serde_json::{Value, json};

use super::copy::*;
use super::fields::{labelled, line, toggle};
use super::grants::{client_detail, configuration, description, draft_for, read_only, valid, writable};
use super::{request, str_of};
use crate::app::State;
use crate::settings::browser::parts::inline_error;
use crate::settings::rows;
use crate::theme::Look;
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_12, TEXT_13, TEXT_17, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::choice::radio_group;

/// One app Milagre can set up (`LocalMcpClient`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Client {
    pub id: String,
    pub label: String,
    pub enabled: bool,
    pub state: String,
    pub problem: Option<String>,
    pub connection: Option<Value>,
}

/// A connection's id, name and grants (`LocalMcpConnection`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Connection {
    pub id: String,
    pub label: String,
    pub client_id: Option<String>,
    pub revoked: bool,
    pub expires_at: Option<String>,
    pub grants: Value,
}

/// A credential `local-mcp:create` or `rotate` returned. Only copied, never drawn, logged or printed.
#[derive(Clone, Default)]
pub struct Credential {
    url: String,
    token: String,
}

impl std::fmt::Debug for Credential {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Credential(••••)")
    }
}

impl Credential {
    /// `localMcpClientConfig`: what Copy MCP config puts on the clipboard.
    pub fn config(&self) -> String {
        let value =
            json!({ "mcpServers": { "milagre": { "url": self.url, "headers": { "Authorization": format!("Bearer {}", self.token) } } } });
        serde_json::to_string_pretty(&value).unwrap_or_default()
    }
}

/// What `local-mcp:status` sends.
#[derive(Clone, Debug, Default)]
pub struct Status {
    pub clients: Vec<Client>,
    pub connections: Vec<Connection>,
    pub designs_on: bool,
    pub projects: Vec<(String, String)>,
}

/// Which access a draft grants (`LocalMcpDraft.kind`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Kind {
    #[default]
    Projects,
    AllProjects,
    Designs,
}

/// The editor's form (`LocalMcpDraft`).
#[derive(Clone, Debug, Default)]
pub struct Draft {
    pub label: TextEdit,
    pub kind: Kind,
    pub project_paths: Vec<String>,
    pub chat_id: TextEdit,
    pub design_ids: TextEdit,
    pub write: bool,
    pub connectors: usize,
    pub connector_ids: Vec<String>,
}

/// What the Milagre MCP section shows.
#[derive(Clone, Debug, Default)]
pub struct Model {
    pub status: Option<Status>,
    pub error: Option<String>,
    pub setup: Option<String>,
    pub draft: Draft,
    pub custom_open: bool,
    pub credential: Option<Credential>,
    pub copied: bool,
    pub manage_open: bool,
}

fn connection(v: &Value) -> Connection {
    Connection {
        id: str_of(v, "id"),
        label: str_of(v, "label"),
        client_id: v.get("clientId").and_then(Value::as_str).map(str::to_string),
        revoked: v.get("revokedAt").and_then(Value::as_str).is_some(),
        expires_at: v.get("expiresAt").and_then(Value::as_str).map(str::to_string),
        grants: v.get("grants").cloned().unwrap_or_else(|| json!({})),
    }
}

/// `local-mcp:status`.
pub fn read(s: &mut State) {
    request(s, "local-mcp/status", "local-mcp:status", json!([]), |s, answer| status(&mut s.settings.pages.connectors.local, answer));
}

fn status(model: &mut Model, answer: anyhow::Result<Value>) {
    match answer {
        Ok(v) => {
            let list = |key: &str| v.get(key).and_then(Value::as_array).cloned().unwrap_or_default();
            model.status = Some(Status {
                clients: list("clients")
                    .iter()
                    .map(|c| Client {
                        id: str_of(c, "id"),
                        label: str_of(c, "label"),
                        enabled: c.get("enabled").and_then(Value::as_bool).unwrap_or(false),
                        state: str_of(c, "state"),
                        problem: c.get("problem").and_then(Value::as_str).map(str::to_string),
                        connection: c.get("connection").cloned(),
                    })
                    .collect(),
                connections: list("connections").iter().map(connection).collect(),
                designs_on: list("groups").iter().any(|g| g["id"] == "designs" && g["enabled"] == true),
                projects: list("projects").iter().map(|p| (str_of(p, "name"), str_of(p, "path"))).collect(),
            });
            model.error = None;
        }
        Err(e) => model.error = Some(e.to_string()),
    }
}

fn credential_of(v: &Value) -> Credential {
    Credential { url: str_of(v, "url"), token: str_of(v, "token") }
}

impl State {
    /// One write, then the status read again; `then` gets what it answered, and a failure shows in the tab.
    fn local_write(&mut self, method: &str, args: Value, then: impl FnOnce(&mut State, Value) + 'static) {
        let slot = format!("local-mcp/{method}/{args}");
        request(self, slot, method, args, |s, answer| match answer {
            Ok(v) => {
                read(s);
                then(s, v);
            }
            Err(e) => s.settings.pages.connectors.local.error = Some(e.to_string()),
        });
    }

    pub fn local_mcp_refresh(&mut self) {
        read(self);
    }

    /// Opens the editor for a client, or for a custom connection when `None`.
    pub fn local_mcp_open(&mut self, client: Option<&Client>) {
        let model = &mut self.settings.pages.connectors.local;
        model.credential = None;
        model.error = None;
        model.copied = false;
        model.setup = Some(client.map_or_else(|| "custom".to_string(), |c| c.id.clone()));
        model.draft = match client.and_then(|c| c.connection.as_ref()) {
            Some(conn) => draft_for(&str_of(conn, "label"), &conn["grants"]),
            None => Draft {
                label: TextEdit::new(client.map(|c| c.label.as_str()).unwrap_or_default()),
                design_ids: TextEdit::new("*"),
                ..Draft::default()
            },
        };
    }

    pub fn local_mcp_cancel(&mut self) {
        self.settings.pages.connectors.local.setup = None;
    }

    /// The client's checkbox: off disables it, on opens its editor.
    pub fn local_mcp_check(&mut self, client: &Client) {
        if client.enabled {
            self.settings.pages.connectors.local.setup = None;
            self.local_write("local-mcp:disableClient", json!([client.id]), |_, _| {});
        } else if self.settings.pages.connectors.local.setup.as_deref() == Some(client.id.as_str()) {
            self.settings.pages.connectors.local.setup = None;
        } else {
            self.local_mcp_open(Some(client));
        }
    }

    /// Enable or Save access for a client, or Create configuration for a custom connection.
    pub fn local_mcp_submit(&mut self) {
        let model = &self.settings.pages.connectors.local;
        let Some(setup) = model.setup.clone() else { return };
        let mut config = configuration(&model.draft);
        let client = model.status.as_ref().and_then(|s| s.clients.iter().find(|c| c.id == setup)).cloned();
        if let Some(at) = client.as_ref().and_then(|c| c.connection.as_ref()).and_then(|c| c.get("expiresAt")) {
            config["expiresAt"] = at.clone();
        }
        match &client {
            Some(c) => self.local_write("local-mcp:enableClient", json!([c.id, config]), |s, _| {
                s.settings.pages.connectors.local.setup = None;
            }),
            None => self.local_write("local-mcp:create", json!([config]), |s, v| {
                let model = &mut s.settings.pages.connectors.local;
                model.credential = Some(credential_of(&v));
                model.setup = None;
            }),
        }
    }

    pub fn local_mcp_custom(&mut self) {
        let model = &mut self.settings.pages.connectors.local;
        let open = model.custom_open;
        model.custom_open = !open;
        if open {
            if model.setup.as_deref() == Some("custom") {
                model.setup = None;
            }
            model.credential = None;
        } else if !model.status.as_ref().is_some_and(|s| s.connections.iter().any(|c| c.client_id.is_none())) {
            self.local_mcp_open(None);
        }
    }

    pub fn local_mcp_copy(&mut self, tx: &mut Tx) {
        let model = &mut self.settings.pages.connectors.local;
        if let Some(c) = &model.credential {
            tx.copy(c.config());
            model.copied = true;
        }
    }

    pub fn local_mcp_done(&mut self) {
        let model = &mut self.settings.pages.connectors.local;
        model.credential = None;
        model.copied = false;
    }

    pub fn local_mcp_rotate(&mut self, id: &str) {
        self.settings.pages.connectors.local.copied = false;
        self.local_write("local-mcp:rotate", json!([id]), |s, v| {
            s.settings.pages.connectors.local.credential = Some(credential_of(&v));
        });
    }

    pub fn local_mcp_restrict(&mut self, c: &Connection) {
        self.local_write("local-mcp:update", json!([c.id, read_only(c)]), |_, _| {});
    }

    pub fn local_mcp_revoke(&mut self, id: &str) {
        self.local_write("local-mcp:revoke", json!([id]), |_, _| {});
    }
}

fn small(look: Look, key: String, label: &str, variant: Variant, f: impl Fn(&mut State, &mut Tx) + 'static) -> El {
    Button::new(key, label).variant(variant).size(Size::Sm).on_press(f).build(look)
}

fn muted(look: Look, words: &str) -> El {
    text(words).font(look.ui(weight(TEXT_12, REGULAR))).color(look.t.ink2).w_full().wrap()
}

fn scope_fields(look: Look, status: &Status, d: &Draft) -> El {
    let t = look.t;
    let kind = match d.kind {
        Kind::Projects => 0,
        Kind::AllProjects => 1,
        Kind::Designs => 2,
    };
    let mut out = col().w_full().gap(10.0).child(labelled(
        look,
        "Allow access to",
        radio_group(
            look,
            "settings/local-mcp/kind",
            "Allow access to",
            &["Projects", "All Projects", "Designs only"],
            kind,
            |s: &mut State, i, _| {
                s.settings.pages.connectors.local.draft.kind = [Kind::Projects, Kind::AllProjects, Kind::Designs][i];
            },
        ),
    ));
    out = match d.kind {
        Kind::Projects if status.projects.is_empty() => out.child(muted(look, "Open a Project in Milagre to grant access to it.")),
        Kind::Projects => out.children(status.projects.iter().map(|(name, path)| {
            let on = d.project_paths.contains(path);
            let p = path.clone();
            row()
                .w_full()
                .gap(8.0)
                .child(toggle(look, format!("settings/local-mcp/project/{path}"), name, on, move |s| {
                    let paths = &mut s.settings.pages.connectors.local.draft.project_paths;
                    if on { paths.retain(|x| *x != p) } else { paths.push(p.clone()) }
                }))
                .child(
                    col()
                        .grow(1.0)
                        .min_w(0.0)
                        .child(text(name).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink))
                        .child(text(path).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).wrap_anywhere()),
                )
        })),
        Kind::AllProjects => out.child(muted(look, "Includes every Project open in Milagre now and any Project added later.")),
        Kind::Designs => {
            out = out
                .child(labelled(
                    look,
                    "Chat reference",
                    line(look, "settings/local-mcp/chat", &d.chat_id, "Chat reference", "/path/to/project#123", |s: &mut State| {
                        &mut s.settings.pages.connectors.local.draft.chat_id
                    }),
                ))
                .child(labelled(
                    look,
                    "Design IDs",
                    line(look, "settings/local-mcp/designs", &d.design_ids, "Design IDs", "", |s: &mut State| {
                        &mut s.settings.pages.connectors.local.draft.design_ids
                    }),
                ))
                .child(muted(look, "Use * for all designs in this Chat, or separate IDs with commas. Public sharing is separate."));
            if status.designs_on { out } else { out.child(muted(look, "Design tools are unavailable while Designs is off.")) }
        }
    };
    let write_label = if d.kind == Kind::Designs { "Allow design edits" } else { LOCAL_WRITE };
    let on = d.write;
    out.child(
        row()
            .w_full()
            .gap(8.0)
            .center_y()
            .child(toggle(look, "settings/local-mcp/write".into(), write_label, on, move |s| {
                s.settings.pages.connectors.local.draft.write = !on
            }))
            .child(text(write_label).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink)),
    )
}

fn connector_fields(look: Look, s: &State, d: &Draft) -> El {
    let t = look.t;
    let mut out = col()
        .w_full()
        .gap(8.0)
        .child(text("Connectors").font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2))
        .child(muted(look, "Lets this app use the tools of the Connectors on this computer, through Milagre."))
        .child(radio_group(
            look,
            "settings/local-mcp/connectors",
            "Connectors",
            &["No connectors", "All connectors", "Choose connectors"],
            d.connectors,
            |s: &mut State, i, _| {
                s.settings.pages.connectors.local.draft.connectors = i;
            },
        ));
    if d.connectors == 2 {
        let list = s.settings.pages.connectors.connectors.clone().unwrap_or_default();
        if list.is_empty() {
            out = out.child(muted(look, "Add a Connector in Settings › Connectors first."));
        }
        for c in list {
            let on = d.connector_ids.contains(&c.id);
            let id = c.id.clone();
            out = out.child(
                row()
                    .gap(8.0)
                    .center_y()
                    .child(toggle(look, format!("settings/local-mcp/connector/{}", c.id), &c.name, on, move |s| {
                        let ids = &mut s.settings.pages.connectors.local.draft.connector_ids;
                        if on { ids.retain(|x| *x != id) } else { ids.push(id.clone()) }
                    }))
                    .child(text(&c.name).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink)),
            );
        }
    }
    out
}

fn editor(look: Look, s: &State, status: &Status, client: Option<&Client>) -> El {
    let t = look.t;
    let d = &s.settings.pages.connectors.local.draft;
    let title = client.map_or_else(|| "Custom connection".to_string(), |c| format!("Access for {}", c.label));
    let submit = match client {
        Some(c) if c.enabled => "Save access".to_string(),
        Some(c) => format!("Enable {}", c.label),
        None => "Create configuration".into(),
    };
    let mut form = col()
        .key("settings/local-mcp/editor")
        .w_full()
        .px(16.0)
        .py(20.0)
        .gap(16.0)
        .fill(t.hover)
        .child(text(title).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink));
    if client.is_none() {
        form = form.child(labelled(
            look,
            "Connection name",
            line(look, "settings/local-mcp/name", &d.label, "Connection name", "", |s: &mut State| {
                &mut s.settings.pages.connectors.local.draft.label
            }),
        ));
    }
    form.child(scope_fields(look, status, d)).child(connector_fields(look, s, d)).child(
        row()
            .gap(8.0)
            .child(
                Button::new("settings/local-mcp/submit", &submit)
                    .disabled(!valid(d))
                    .on_press(|s: &mut State, _: &mut Tx| s.local_mcp_submit())
                    .build(look),
            )
            .child(
                Button::new("settings/local-mcp/cancel", "Cancel")
                    .variant(Variant::Secondary)
                    .on_press(|s: &mut State, _: &mut Tx| s.local_mcp_cancel())
                    .build(look),
            ),
    )
}

fn client_row(look: Look, model: &Model, c: &Client) -> El {
    let t = look.t;
    let detail = client_detail(c);
    let (open_c, check_c) = (c.clone(), c.clone());
    row()
        .key(format!("settings/local-mcp/client/{}", c.id))
        .w_full()
        .min_h(56.0)
        .py(12.0)
        .gap(16.0)
        .center_y()
        .child(col().grow(1.0).min_w(0.0).gap(4.0).child(text(&c.label).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink)).children(
            (!detail.is_empty()).then(|| {
                text(detail)
                    .font(look.ui(weight(TEXT_12, REGULAR)))
                    .color(if c.problem.is_some() { t.red_ink } else { t.ink2 })
                    .w_full()
                    .wrap_anywhere()
            }),
        ))
        .children((c.enabled || c.state == "error").then(|| {
            small(look, format!("settings/local-mcp/set-up/{}", c.id), "Set up", Variant::Quiet, move |s: &mut State, _| {
                s.local_mcp_open(Some(&open_c))
            })
        }))
        .child(if c.state == "unavailable" {
            el().size(20.0, 20.0).opacity(0.4).child(toggle(
                look,
                format!("settings/local-mcp/enable/{}", c.id),
                &format!("Enable {}", c.label),
                c.enabled,
                |_| {},
            ))
        } else {
            toggle(look, format!("settings/local-mcp/enable/{}", c.id), &format!("Enable {}", c.label), c.enabled, move |s| {
                s.local_mcp_check(&check_c)
            })
            .expanded(model.setup.as_deref() == Some(c.id.as_str()))
        })
}

fn custom(look: Look, s: &State, status: &Status) -> El {
    let t = look.t;
    let model = &s.settings.pages.connectors.local;
    let open = model.custom_open;
    let head = row()
        .key(rows::row_key(CUSTOM_MCP))
        .w_full()
        .gap(12.0)
        .center_y()
        .justify_between()
        .child(text(CUSTOM_MCP).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).role("heading").level(3))
        .child(toggle(look, "settings/local-mcp/custom".into(), CUSTOM_MCP, open, |s| s.local_mcp_custom()).expanded(open));
    let mut out = col().w_full().gap(12.0).pt(24.0).border_sides([1.0, 0.0, 0.0, 0.0], t.line).child(head);
    if !open {
        return out;
    }
    out = out.child(muted(look, LOCAL_CUSTOM_INTRO));
    if model.setup.as_deref() != Some("custom") && model.credential.is_none() {
        out = out.child(
            row().key(rows::row_key(CREATE_MCP_CONFIG)).child(
                Button::new("settings/local-mcp/create", CREATE_MCP_CONFIG)
                    .variant(Variant::Secondary)
                    .on_press(|s: &mut State, _: &mut Tx| s.local_mcp_open(None))
                    .build(look),
            ),
        );
    }
    if model.setup.as_deref() == Some("custom") {
        out = out.child(editor(look, s, status, None));
    }
    if model.credential.is_some() {
        out = out.child(
            col().key("settings/local-mcp/credential").w_full().gap(12.0).py(8.0).child(muted(look, LOCAL_COPY_NOW)).child(
                row()
                    .gap(8.0)
                    .child(small(
                        look,
                        "settings/local-mcp/copy".into(),
                        if model.copied { "Copied" } else { "Copy MCP config" },
                        Variant::Secondary,
                        |s: &mut State, tx| s.local_mcp_copy(tx),
                    ))
                    .child(small(look, "settings/local-mcp/done".into(), "Done", Variant::Secondary, |s: &mut State, _| {
                        s.local_mcp_done()
                    })),
            ),
        );
    }
    let customs: Vec<&Connection> = status.connections.iter().filter(|c| c.client_id.is_none()).collect();
    if !customs.is_empty() {
        out = out.child(manage(look, s, &customs));
    }
    out
}

fn manage(look: Look, s: &State, customs: &[&Connection]) -> El {
    let t = look.t;
    let open = s.settings.pages.connectors.local.manage_open;
    let summary = text(format!("Manage custom connections ({})", customs.len()))
        .key("settings/local-mcp/manage")
        .role("button")
        .expanded(open)
        .focusable(true)
        .font(look.ui(weight(TEXT_12, REGULAR)))
        .color(t.ink2)
        .py(8.0)
        .on_press(move |s: &mut State| s.settings.pages.connectors.local.manage_open = !open);
    let mut out = col().w_full().child(summary);
    if !open {
        return out;
    }
    for c in customs {
        let active = !c.revoked && c.expires_at.is_none();
        let suffix = if c.revoked {
            " (Revoked)"
        } else if c.expires_at.is_some() {
            " (Expired)"
        } else {
            ""
        };
        let mut item = col()
            .key(format!("settings/local-mcp/connection/{}", c.id))
            .w_full()
            .py(12.0)
            .gap(8.0)
            .border_sides([1.0, 0.0, 0.0, 0.0], t.line)
            .child(text(format!("{}{suffix}", c.label)).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink))
            .child(text(description(c)).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).w_full().wrap_anywhere());
        if active {
            let (rotate, restrict, revoke) = (c.id.clone(), (*c).clone(), c.id.clone());
            item = item.child(
                row()
                    .flex_wrap()
                    .gap(8.0)
                    .child(small(
                        look,
                        format!("settings/local-mcp/rotate/{}", c.id),
                        "Replace credential",
                        Variant::Secondary,
                        move |s: &mut State, _| s.local_mcp_rotate(&rotate),
                    ))
                    .children(writable(c).then(|| {
                        small(
                            look,
                            format!("settings/local-mcp/restrict/{}", c.id),
                            "Restrict to read",
                            Variant::Secondary,
                            move |s: &mut State, _| s.local_mcp_restrict(&restrict),
                        )
                    }))
                    .child(small(
                        look,
                        format!("settings/local-mcp/revoke/{}", c.id),
                        "Revoke",
                        Variant::DangerGhost,
                        move |s: &mut State, _| s.local_mcp_revoke(&revoke),
                    )),
            );
        }
        out = out.child(item);
    }
    out
}

/// The Milagre MCP section, under the MCP servers.
pub fn view(look: Look, s: &State) -> El {
    let t = look.t;
    let model = &s.settings.pages.connectors.local;
    let mut out = col()
        .key("settings/local-mcp")
        .w_full()
        .mt(40.0)
        .gap(24.0)
        .child(
            text(MILAGRE_MCP)
                .key(rows::row_key(MILAGRE_MCP))
                .font(look.ui(weight(TEXT_17, SEMIBOLD)))
                .color(t.ink)
                .role("heading")
                .level(2),
        )
        .child(text(LOCAL_INTRO).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).w_full().wrap());
    if let Some(e) = &model.error {
        out = out.child(inline_error(look, e, 13.0));
    }
    let Some(status) = &model.status else {
        return if model.error.is_none() {
            out.child(text(LOCAL_LOADING).role("status").font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2))
        } else {
            out
        };
    };
    let mut clients = col().w_full();
    for (i, c) in status.clients.iter().enumerate() {
        let mut block = col().w_full().child(client_row(look, model, c));
        if model.setup.as_deref() == Some(c.id.as_str()) {
            block = block.child(editor(look, s, status, Some(c)));
        }
        if i > 0 {
            block = block.border_sides([1.0, 0.0, 0.0, 0.0], t.line);
        }
        clients = clients.child(block);
    }
    out.child(clients)
        .child(
            row()
                .w_full()
                .gap(16.0)
                .justify_between()
                .child(text(LOCAL_FOOTER).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).grow(1.0).min_w(0.0).wrap())
                .child(small(look, "settings/local-mcp/refresh".into(), "Refresh", Variant::Quiet, |s: &mut State, _| {
                    s.local_mcp_refresh()
                })),
        )
        .child(custom(look, s, status))
}
