//! What the Secrets page's buttons and dialogs do: each write a `secrets:*` call, then the vault read again.

use rune::{FileDialogOptions, TextEdit, Tx};
use serde_json::{Map, Value, json};

use super::copy::{login_name, login_site, name_problem};
use super::{Dialog, Form, Model, Peer, Picked, Use, read, request};
use crate::app::State;

/// The slot of the open dialog's save, which disables its buttons while it runs (`busy`).
pub const SAVE: &str = "secrets/save";
/// The slot of a sharing change, which disables every computer's box while it runs.
pub const SHARE: &str = "secrets/share";

/// `fieldsOf`: the scope and opt-ins a save sends.
fn fields(form: &Form, file: bool, note: &str) -> Map<String, Value> {
    let mut out = Map::new();
    out.insert("projects".into(), form.scope.as_ref().map_or(json!("all"), |list| json!(list)));
    out.insert("delivery".into(), json!(if form.ambient && !file { "ambient" } else { "on-demand" }));
    out.insert("askEachUse".into(), json!(form.ask_each_use));
    out.insert("unattended".into(), json!(form.unattended));
    let note = note.trim();
    out.insert("note".into(), if note.is_empty() { Value::Null } else { json!(note) });
    out
}

fn source_ready(form: &Form) -> bool {
    if form.file_mode { form.file.is_some() } else { !form.value.text.is_empty() }
}

fn scope_ready(form: &Form) -> bool {
    form.scope.as_ref().is_none_or(|list| !list.is_empty())
}

/// Whether the open dialog's primary action can run.
pub fn ready(model: &Model) -> bool {
    let form = &model.form;
    match &model.dialog {
        Some(Dialog::Add) => {
            let name = form.name.text.trim();
            !name.is_empty() && name_problem(name).is_none() && source_ready(form) && scope_ready(form)
        }
        Some(Dialog::AddLogin) => matches!(login_site(&form.site.text), Ok(Some(_))) && !form.value.text.is_empty() && scope_ready(form),
        Some(Dialog::Replace(_)) => source_ready(form),
        Some(Dialog::Edit(_) | Dialog::Import(_) | Dialog::ImportLogins(_)) => scope_ready(form),
        _ => true,
    }
}

fn picked(path: &std::path::Path) -> Picked {
    Picked {
        path: path.to_string_lossy().into_owned(),
        file_name: path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
    }
}

impl State {
    /// Opens `dialog` with a fresh form; Edit starts from the secret's scope, opt-ins and note.
    pub fn secrets_open(&mut self, dialog: Dialog) {
        let model = &mut self.settings.pages.secrets;
        let mut form = Form::default();
        if let Dialog::Edit(name) = &dialog
            && let Some(secret) = model.find(name)
        {
            form.note = TextEdit::new(secret.note.clone().unwrap_or_default());
            form.scope = secret.projects.clone();
            form.last_chosen = secret.projects.clone().unwrap_or_default();
            form.ambient = secret.ambient;
            form.ask_each_use = secret.ask_each_use;
            form.unattended = secret.unattended;
        }
        model.form = form;
        model.dialog = Some(dialog);
        self.settings.surfaces.close();
    }

    pub fn secrets_close(&mut self) {
        let model = &mut self.settings.pages.secrets;
        model.dialog = None;
        model.form = Form::default();
    }

    /// Opens a secret's recent uses (`secrets:log`).
    pub fn secrets_show_log(&mut self, name: &str) {
        self.secrets_open(Dialog::Log { name: name.to_string(), uses: None });
        let name = name.to_string();
        request(self, "secrets/log", "secrets:log", json!([{ "name": name }]), move |s, answer| {
            let Some(Dialog::Log { name: open, uses }) = s.settings.pages.secrets.dialog.as_mut() else { return };
            if *open != name {
                return;
            }
            *uses = Some(answer.map_err(|e| e.to_string()).map(|list| {
                list.as_array()
                    .into_iter()
                    .flatten()
                    .map(|u| Use {
                        at: u.get("at").and_then(Value::as_i64).unwrap_or_default(),
                        chat_id: u.get("chatId").and_then(Value::as_str).unwrap_or_default().into(),
                        computer: u.get("computer").and_then(Value::as_str).unwrap_or_default().into(),
                        command: u.get("command").and_then(Value::as_str).map(str::to_string),
                    })
                    .collect()
            }));
        });
    }

    /// Asks for a file on this computer, then hands its path to `then`.
    fn secrets_pick(tx: &mut Tx, title: &str, then: fn(&mut State, Picked)) {
        if crate::platform::background() {
            return;
        }
        let options = FileDialogOptions { title: title.into(), ..FileDialogOptions::default() };
        tx.open_files(options, move |s: &mut State, result, _tx| {
            if let Some(path) = result.ok().flatten().and_then(|files| files.into_iter().next()) {
                then(s, picked(&path));
            }
        });
    }

    /// Import .env file: pick the file, then choose its scope.
    pub fn secrets_pick_env(tx: &mut Tx) {
        State::secrets_pick(tx, super::copy::IMPORT_ENV, |s, file| s.secrets_open(Dialog::Import(file)));
    }

    /// Import passwords…: pick the exported CSV, then choose its scope.
    pub fn secrets_pick_logins(tx: &mut Tx) {
        State::secrets_pick(tx, super::copy::IMPORT_PASSWORDS, |s, file| s.secrets_open(Dialog::ImportLogins(file)));
    }

    /// The File source's Choose file….
    pub fn secrets_pick_source(tx: &mut Tx) {
        State::secrets_pick(tx, super::copy::CHOOSE_FILE, |s, file| s.settings.pages.secrets.form.file = Some(file));
    }

    fn secrets_request(&self) -> Option<(&'static str, Value)> {
        let model = &self.settings.pages.secrets;
        let form = &model.form;
        let source = |kept: Option<&super::Secret>| -> Map<String, Value> {
            let mut out = Map::new();
            match (&form.file, form.file_mode, kept) {
                (Some(file), true, _) => {
                    out.insert("file".into(), json!(file.path));
                }
                (_, _, Some(secret)) if secret.is_login() => {
                    let login = secret.login.clone().unwrap_or_default();
                    out.insert("value".into(), json!(form.value.text));
                    out.insert("kind".into(), json!("login"));
                    out.insert("login".into(), json!({ "origin": login.origin, "username": login.username }));
                }
                (_, _, Some(secret)) if secret.kind == "file" => {
                    out.insert("value".into(), json!(form.value.text));
                    out.insert("kind".into(), json!("file"));
                    out.insert("fileName".into(), json!(secret.file_name));
                }
                _ => {
                    out.insert("value".into(), json!(form.value.text));
                    out.insert("kind".into(), json!("text"));
                }
            }
            out
        };
        let with = |mut base: Map<String, Value>, extra: Map<String, Value>| {
            base.extend(extra);
            base
        };
        Some(match model.dialog.as_ref()? {
            Dialog::Add => {
                let mut base = Map::new();
                base.insert("name".into(), json!(form.name.text.trim()));
                ("secrets:set", Value::Object(with(with(base, source(None)), fields(form, form.file_mode, &form.note.text))))
            }
            Dialog::AddLogin => {
                let origin = login_site(&form.site.text).ok().flatten()?;
                let username = form.username.text.trim().to_string();
                let base = json!({
                    "name": login_name(&origin, &username), "kind": "login",
                    "login": { "origin": origin, "username": username }, "value": form.value.text,
                });
                let login_form = Form { scope: form.scope.clone(), unattended: form.unattended, ..Form::default() };
                ("secrets:set", Value::Object(with(base.as_object().cloned()?, fields(&login_form, false, &form.note.text))))
            }
            Dialog::Replace(name) => {
                let secret = model.find(name)?;
                let kept = Form {
                    scope: secret.projects.clone(),
                    ambient: secret.ambient,
                    ask_each_use: secret.ask_each_use,
                    unattended: secret.unattended,
                    ..Form::default()
                };
                let file = form.file_mode || secret.kind == "file";
                let mut base = Map::new();
                base.insert("name".into(), json!(name));
                let note = secret.note.clone().unwrap_or_default();
                ("secrets:set", Value::Object(with(with(base, source(Some(secret))), fields(&kept, file, &note))))
            }
            Dialog::Edit(name) => {
                let secret = model.find(name)?;
                let mut base = Map::new();
                base.insert("name".into(), json!(name));
                ("secrets:update", Value::Object(with(base, fields(form, secret.kind == "file", &form.note.text))))
            }
            Dialog::Delete(name) => ("secrets:delete", json!({ "name": name })),
            Dialog::Import(file) => {
                let env = Form {
                    scope: form.scope.clone(),
                    ambient: form.ambient,
                    ask_each_use: form.ask_each_use,
                    unattended: form.unattended,
                    ..Form::default()
                };
                let mut base = Map::new();
                base.insert("file".into(), json!(file.path));
                ("secrets:import", Value::Object(with(base, fields(&env, false, ""))))
            }
            Dialog::ImportLogins(file) => (
                "secrets:import-logins",
                json!({ "file": file.path, "projects": form.scope.as_ref().map_or(json!("all"), |l| json!(l)), "remove": form.remove_export }),
            ),
            _ => return None,
        })
    }

    /// The open dialog's primary action: save, replace, update, delete or import, then read the vault again. A
    /// failure stays in the dialog.
    pub fn secrets_save(&mut self) {
        if !ready(&self.settings.pages.secrets) || self.settings_loading(SAVE) {
            return;
        }
        let Some((method, args)) = self.secrets_request() else { return };
        let dialog = self.settings.pages.secrets.dialog.clone();
        self.settings.pages.secrets.form.error = None;
        request(self, SAVE, method, json!([args]), move |s, answer| s.secrets_saved(dialog, answer));
    }

    fn secrets_saved(&mut self, dialog: Option<Dialog>, answer: anyhow::Result<Value>) {
        let open = self.settings.pages.secrets.dialog == dialog;
        match answer {
            Ok(_) if !open => read(self),
            Err(_) if !open => {}
            Ok(answer) => {
                let strings = |key: &str| -> Vec<String> {
                    answer.get(key).and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).map(str::to_string).collect()
                };
                let skipped = |site: bool| -> Vec<(String, String)> {
                    let label = if site { "site" } else { "name" };
                    answer
                        .get("skipped")
                        .and_then(Value::as_array)
                        .into_iter()
                        .flatten()
                        .map(|e| {
                            let get = |k: &str| e.get(k).and_then(Value::as_str).unwrap_or_default().to_string();
                            (get(label), get("reason"))
                        })
                        .collect()
                };
                let next = match dialog {
                    Some(Dialog::Import(file)) => {
                        Some(Dialog::Imported { file_name: file.file_name, imported: strings("imported"), skipped: skipped(false) })
                    }
                    Some(Dialog::ImportLogins(file)) => Some(Dialog::LoginsImported {
                        file_name: file.file_name,
                        imported: strings("imported").len(),
                        skipped: skipped(true),
                        removed: answer.get("removed").and_then(Value::as_bool).unwrap_or(false),
                    }),
                    _ => None,
                };
                self.secrets_close();
                self.settings.pages.secrets.dialog = next;
                read(self);
            }
            Err(error) => self.settings.pages.secrets.form.error = Some(error.to_string()),
        }
    }

    /// Shares the vault with `computer`, or stops (`secrets:share`).
    pub fn secrets_share(&mut self, computer: &str, on: bool) {
        if self.settings_loading(SHARE) {
            return;
        }
        request(self, SHARE, "secrets:share", json!([{ "computer": computer, "on": on }]), |s, answer| match answer {
            Ok(list) => {
                let model = &mut s.settings.pages.secrets;
                model.sharing = list.as_array().into_iter().flatten().filter_map(Peer::of).collect();
                model.sharing_error = None;
            }
            Err(error) => s.settings.pages.secrets.sharing_error = Some(error.to_string()),
        });
    }
}
