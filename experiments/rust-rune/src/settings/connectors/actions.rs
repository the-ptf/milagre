//! What the Connectors page's buttons do (`useConnectors.ts`): each write a `connectors:*` call, then the list read
//! again. A failure shows in the page's error, or in the open sheet's.

use rune::TextEdit;
use serde_json::{Map, Value, json};

use super::catalog::{self, Values, preset_input};
use super::{Edit, Pair, Setup, Sheet, Tab, read, request};
use crate::app::State;

const REPLACED: &str = "Replaced by a newer sign-in";
/// The slot of the setup's primary action, which reads "Adding…" or "Checking…" while it runs (`busy`).
pub const SUBMIT: &str = "connectors/submit";
/// The slot of the Edit sheet's save, which reads "Saving…" while it runs.
pub const EDIT: &str = "connectors/edit";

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

fn setup_input(preset: Option<&catalog::Preset>, setup: &Setup) -> Result<Value, String> {
    let Some(p) = preset else { return Ok(custom_input(setup)) };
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

fn needs_sign_in(answer: &Value) -> Option<String> {
    (answer.get("state").and_then(Value::as_str) == Some("needs-sign-in"))
        .then(|| answer.get("id").and_then(Value::as_str))?
        .map(str::to_string)
}

impl State {
    /// `run`: one write, then the list read again; a failure shows in the page's error.
    fn connectors_run(&mut self, method: &str, args: Value, then: impl FnOnce(&mut State) + 'static) {
        self.settings.pages.connectors.error = None;
        let slot = format!("connectors/{method}/{args}");
        request(self, slot, method, args, move |s, answer| match answer {
            Ok(_) => {
                read(s);
                then(s);
            }
            Err(e) => s.settings.pages.connectors.error = Some(e.to_string()),
        });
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
        let id = id.to_string();
        request(self, format!("connectors/sign-in/{id}"), "connectors:sign-in", json!([id.clone()]), move |s, answer| {
            let model = &mut s.settings.pages.connectors;
            if let Err(e) = answer
                && !e.to_string().contains(REPLACED)
            {
                model.error = Some(e.to_string());
            }
            if model.signing_in.as_deref() == Some(id.as_str()) {
                model.signing_in = None;
            }
            read(s);
        });
    }

    pub fn connectors_cancel_sign_in(&mut self) {
        self.settings.pages.connectors.signing_in = None;
        self.connectors_run("connectors:cancel-sign-in", json!([]), |_| {});
    }

    pub fn connectors_check(&mut self, id: &str) {
        self.connectors_run("connectors:check", json!([id]), |_| {});
    }

    pub fn connectors_sign_out(&mut self, id: &str) {
        self.connectors_run("connectors:sign-out", json!([id]), |_| {});
    }

    pub fn connectors_remove(&mut self, id: &str) {
        self.connectors_run("connectors:remove", json!([id]), State::connectors_close);
    }

    pub fn connectors_set_access(&mut self, id: &str, account: &super::Account, on: bool, workspace: Option<&str>) {
        let mut args = vec![json!(id), json!(account.provider), json!(account.account_id), json!(on)];
        if let Some(w) = workspace {
            args.push(json!(w));
        }
        self.connectors_run("connectors:access", Value::Array(args), |_| {});
    }

    pub fn connectors_move(&mut self, name: &str) {
        self.settings.pages.connectors.error = None;
        let name = name.to_string();
        request(self, format!("connectors/move/{name}"), "connectors:move", json!([name.clone()]), move |s, answer| match answer {
            Ok(moved) => {
                s.settings.pages.connectors.movable.retain(|m| m.name != name);
                read(s);
                if let Some(id) = needs_sign_in(&moved) {
                    s.connectors_sign_in(&id);
                }
            }
            Err(e) => s.settings.pages.connectors.error = Some(e.to_string()),
        });
    }

    pub fn connectors_dismiss_moved(&mut self) {
        self.connectors_run("connectors:dismiss-moved", json!([]), |s| s.settings.pages.connectors.moved.clear());
    }

    pub fn connectors_forget_mailbox(&mut self, address: &str) {
        self.connectors_run("email:disconnect", json!([address]), |_| {});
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
    /// mailbox. The sheet waits on it ("Adding…") and closes when it's done; a failure stays in the sheet.
    pub fn connectors_submit(&mut self) {
        if self.settings_loading(SUBMIT) {
            return;
        }
        let Some(Sheet::Setup(preset)) = self.settings.pages.connectors.sheet.clone() else { return };
        let preset = preset.as_deref().and_then(catalog::preset);
        let setup = self.settings.pages.connectors.setup.clone();
        self.settings.pages.connectors.setup.error = None;
        let started = match preset {
            Some(p) if p.auth == "email" => email_input(&setup).map(|input| {
                request(self, SUBMIT, "email:connect", json!([input]), |s, answer| s.connectors_submitted(answer.map(|_| ())));
            }),
            Some(p) if p.id == "linear" && !setup.linear_mcp => {
                request(self, SUBMIT, "linear:enabled:save", json!([true]), |s, answer| match answer {
                    Ok(_) => request(s, SUBMIT, "linear:connect", json!([{ "window": true }]), |s, answer| {
                        s.connectors_submitted(answer.map(|_| ()));
                    }),
                    Err(e) => s.connectors_submitted(Err(e)),
                });
                Ok(())
            }
            _ => setup_input(preset, &setup).map(|input| {
                request(self, SUBMIT, "connectors:add", json!([input]), |s, answer| match answer {
                    Ok(added) => {
                        s.connectors_submitted(Ok(()));
                        if let Some(id) = needs_sign_in(&added) {
                            s.connectors_sign_in(&id);
                        }
                    }
                    Err(e) => s.connectors_submitted(Err(e)),
                });
            }),
        };
        if let Err(e) = started {
            self.settings.pages.connectors.setup.error = Some(e);
        }
    }

    fn connectors_submitted(&mut self, done: anyhow::Result<()>) {
        match done {
            Ok(()) => {
                self.connectors_close_sheet();
                read(self);
                super::linear::read(self);
            }
            Err(e) => self.settings.pages.connectors.setup.error = Some(e.to_string()),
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

    /// Saves the Edit sheet ("Saving…" while it runs); a new Client ID signs in right after.
    pub fn connectors_save_edit(&mut self) {
        if self.settings_loading(EDIT) {
            return;
        }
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
        let id = edit.id.clone();
        request(self, EDIT, "connectors:update", json!([edit.id, patch]), move |s, answer| match answer {
            Ok(_) => {
                s.settings.pages.connectors.edit = None;
                read(s);
                if sign_in {
                    s.connectors_sign_in(&id);
                }
            }
            Err(e) => {
                if let Some(form) = s.settings.pages.connectors.edit.as_mut() {
                    form.error = Some(e.to_string());
                }
            }
        });
    }
}
