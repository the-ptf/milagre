//! What the Connectors page's buttons do (`useConnectors.ts`): each write a `connectors:*` call, then the list read
//! again. A failure shows in the page's error, or in the open sheet's.

use rune::TextEdit;
use serde_json::{Map, Value, json};

use super::catalog::{self, Values, preset_input};
use super::{Edit, Pair, Setup, Sheet, Tab, call, read};
use crate::app::State;

const STILL_LOADING: &str = "Still loading.";
const REPLACED: &str = "Replaced by a newer sign-in";

/// `headersOf`: the rows with a name and a value.
pub fn pairs_of(pairs: &[Pair]) -> Map<String, Value> {
    pairs
        .iter()
        .filter(|p| !p.key.text.trim().is_empty() && !p.value.text.is_empty())
        .map(|p| (p.key.text.trim().to_string(), json!(p.value.text)))
        .collect()
}

/// `emailInput`: what `email:connect` gets; a blank host and port fall back to the provider's server.
pub fn email_input(setup: &Setup) -> Result<Value, String> {
    let port = setup.port.text.trim();
    if !port.is_empty() && !port.chars().all(|c| c.is_ascii_digit()) {
        return Err("Enter the IMAP port as a number, usually 993.".into());
    }
    let mut input = json!({ "address": setup.address.text.trim(), "password": setup.password.text });
    if !setup.host.text.trim().is_empty() {
        input["host"] = json!(setup.host.text.trim());
    }
    if let Ok(port) = port.parse::<u64>() {
        input["port"] = json!(port);
    }
    Ok(input)
}

fn custom_input(setup: &Setup) -> Value {
    let name = setup.name.text.trim();
    if setup.command_kind {
        let args: Vec<&str> = setup.args.text.lines().filter(|a| !a.trim().is_empty()).collect();
        return json!({ "name": name, "command": setup.command.text.trim(), "args": args, "env": pairs_of(&setup.pairs) });
    }
    let mut input = json!({ "name": name, "url": setup.url.text.trim(), "headers": pairs_of(&setup.pairs) });
    if !setup.client_id.text.trim().is_empty() {
        input["clientId"] = json!(setup.client_id.text.trim());
    }
    if !setup.client_secret.text.is_empty() {
        input["clientSecret"] = json!(setup.client_secret.text);
    }
    input
}

impl State {
    fn connectors_run(&mut self, method: &str, args: Value) -> bool {
        self.settings.pages.connectors.error = None;
        match call(self, method, args) {
            Ok(_) => {
                read(self);
                true
            }
            Err(e) => {
                self.settings.pages.connectors.error = Some(e.to_string());
                false
            }
        }
    }

    /// Shows the Connectors list or the MCP servers.
    pub fn connectors_tab(&mut self, tab: Tab) {
        self.settings.pages.connectors.tab = Some(tab);
        if tab == Tab::Mcp && self.settings.pages.connectors.mcp.checks.is_none() {
            super::mcp::read(self);
            super::local::read(self);
        }
    }

    pub fn connectors_open(&mut self, id: &str) {
        let model = &mut self.settings.pages.connectors;
        model.open = Some(id.to_string());
        model.confirming_remove = false;
    }

    pub fn connectors_close(&mut self) {
        let model = &mut self.settings.pages.connectors;
        model.open = None;
        model.linear_dismissed = true;
        model.confirming_remove = false;
    }

    /// Signs in to a connector in the browser; until the browser comes back the drawer says so.
    pub fn connectors_sign_in(&mut self, id: &str) {
        self.settings.pages.connectors.signing_in = Some(id.to_string());
        self.settings.pages.connectors.error = None;
        match call(self, "connectors:sign-in", json!([id])) {
            Err(e) if e.to_string() == STILL_LOADING => return,
            Err(e) if !e.to_string().contains(REPLACED) => self.settings.pages.connectors.error = Some(e.to_string()),
            _ => {}
        }
        self.settings.pages.connectors.signing_in = None;
        read(self);
    }

    pub fn connectors_cancel_sign_in(&mut self) {
        self.settings.pages.connectors.signing_in = None;
        self.connectors_run("connectors:cancel-sign-in", json!([]));
    }

    pub fn connectors_check(&mut self, id: &str) {
        self.connectors_run("connectors:check", json!([id]));
    }

    pub fn connectors_sign_out(&mut self, id: &str) {
        self.connectors_run("connectors:sign-out", json!([id]));
    }

    pub fn connectors_remove(&mut self, id: &str) {
        if self.connectors_run("connectors:remove", json!([id])) {
            self.connectors_close();
        }
    }

    pub fn connectors_set_access(&mut self, id: &str, account: &super::Account, on: bool, workspace: Option<&str>) {
        let mut args = vec![json!(id), json!(account.provider), json!(account.account_id), json!(on)];
        if let Some(w) = workspace {
            args.push(json!(w));
        }
        self.connectors_run("connectors:access", Value::Array(args));
    }

    pub fn connectors_move(&mut self, name: &str) {
        match call(self, "connectors:move", json!([name])) {
            Ok(moved) => {
                self.settings.pages.connectors.movable.retain(|m| m.name != name);
                read(self);
                if moved.get("state").and_then(Value::as_str) == Some("needs-sign-in")
                    && let Some(id) = moved.get("id").and_then(Value::as_str)
                {
                    self.connectors_sign_in(id);
                }
            }
            Err(e) => self.settings.pages.connectors.error = Some(e.to_string()),
        }
    }

    pub fn connectors_dismiss_moved(&mut self) {
        if self.connectors_run("connectors:dismiss-moved", json!([])) {
            self.settings.pages.connectors.moved.clear();
        }
    }

    pub fn connectors_forget_mailbox(&mut self, address: &str) {
        self.connectors_run("email:disconnect", json!([address]));
    }

    /// Opens Add connector on the gallery, or straight on a preset's setup.
    pub fn connectors_add(&mut self, preset: Option<String>) {
        let model = &mut self.settings.pages.connectors;
        model.query = TextEdit::default();
        model.category = None;
        match preset {
            Some(id) => self.connectors_setup(Some(id)),
            None => model.sheet = Some(Sheet::Gallery),
        }
    }

    /// Shows one preset's form, or the custom connector's, with fresh fields.
    pub fn connectors_setup(&mut self, preset: Option<String>) {
        let mut setup = Setup::default();
        if let Some(p) = preset.as_deref().and_then(catalog::preset) {
            setup.name = TextEdit::new(p.name.clone());
            setup.region = p.regions.first().map(|r| r.label.clone());
            if let Some(command) = &p.command {
                setup.env = command
                    .env
                    .iter()
                    .map(|f| (f.name.clone(), if f.secret { TextEdit::new("").secure() } else { TextEdit::default() }))
                    .collect();
            }
        }
        let model = &mut self.settings.pages.connectors;
        model.setup = setup;
        model.sheet = Some(Sheet::Setup(preset));
    }

    pub fn connectors_close_sheet(&mut self) {
        let model = &mut self.settings.pages.connectors;
        model.sheet = None;
        model.setup = Setup::default();
    }

    /// The setup's primary action: add a connector (signing in after when it asks), sign in to Linear, or add a
    /// mailbox. A failure stays in the sheet.
    pub fn connectors_submit(&mut self) {
        let Some(Sheet::Setup(preset)) = self.settings.pages.connectors.sheet.clone() else { return };
        let preset = preset.as_deref().and_then(catalog::preset);
        let setup = self.settings.pages.connectors.setup.clone();
        let result: Result<(), String> = match preset {
            Some(p) if p.auth == "email" => {
                email_input(&setup).and_then(|input| call(self, "email:connect", json!([input])).map(|_| ()).map_err(|e| e.to_string()))
            }
            Some(p) if p.id == "linear" && !setup.linear_mcp => call(self, "linear:enabled:save", json!([true]))
                .and_then(|_| call(self, "linear:connect", json!([{ "window": true }])))
                .map(|_| ())
                .or_else(|e| if e.to_string() == STILL_LOADING { Ok(()) } else { Err(e.to_string()) }),
            _ => {
                let input = match preset {
                    Some(p) => {
                        let env: Vec<(String, String)> = setup.env.iter().map(|(k, v)| (k.clone(), v.text.clone())).collect();
                        let values = Values {
                            name: setup.name.text.trim(),
                            token: &setup.token.text,
                            client_id: &setup.client_id.text,
                            client_secret: &setup.client_secret.text,
                            region: setup.region.as_deref(),
                            env: &env,
                        };
                        preset_input(p, &values)
                    }
                    None => Ok(custom_input(&setup)),
                };
                input.and_then(|input| {
                    let added = call(self, "connectors:add", json!([input])).map_err(|e| e.to_string())?;
                    if added.get("state").and_then(Value::as_str) == Some("needs-sign-in")
                        && let Some(id) = added.get("id").and_then(Value::as_str)
                    {
                        let id = id.to_string();
                        read(self);
                        self.connectors_sign_in(&id);
                    }
                    Ok(())
                })
            }
        };
        match result {
            Ok(()) => {
                self.connectors_close_sheet();
                read(self);
                super::linear::read(self);
            }
            Err(e) => self.settings.pages.connectors.setup.error = Some(e),
        }
    }

    pub fn connectors_edit(&mut self, id: &str) {
        let Some(c) = self.settings.pages.connectors.find(id).cloned() else { return };
        self.settings.pages.connectors.edit = Some(Edit {
            id: c.id,
            name: TextEdit::new(c.name),
            client_id: TextEdit::new(c.client_id.unwrap_or_default()),
            client_secret: TextEdit::new("").secure(),
            command: TextEdit::new(c.command.unwrap_or_default()),
            args: TextEdit::new(c.args.join("\n")),
            error: None,
        });
    }

    pub fn connectors_close_edit(&mut self) {
        self.settings.pages.connectors.edit = None;
    }

    /// Saves the Edit sheet; a new Client ID signs in right after.
    pub fn connectors_save_edit(&mut self) {
        let Some(edit) = self.settings.pages.connectors.edit.clone() else { return };
        let Some(c) = self.settings.pages.connectors.find(&edit.id).cloned() else { return };
        let mut patch = json!({ "name": edit.name.text.trim() });
        let mut sign_in = false;
        if c.kind == "command" {
            patch["command"] = json!(edit.command.text.trim());
            patch["args"] = json!(edit.args.text.lines().filter(|a| !a.trim().is_empty()).collect::<Vec<_>>());
        } else {
            let id = edit.client_id.text.trim();
            if id != c.client_id.as_deref().unwrap_or_default() {
                patch["clientId"] = json!(id);
                sign_in = !id.is_empty();
            }
            if !edit.client_secret.text.is_empty() {
                patch["clientSecret"] = json!(edit.client_secret.text);
            }
        }
        match call(self, "connectors:update", json!([edit.id, patch])) {
            Ok(_) => {
                self.settings.pages.connectors.edit = None;
                read(self);
                if sign_in {
                    self.connectors_sign_in(&edit.id);
                }
            }
            Err(e) => {
                if let Some(form) = self.settings.pages.connectors.edit.as_mut() {
                    form.error = Some(e.to_string());
                }
            }
        }
    }
}
