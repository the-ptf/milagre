//! What input does to the picker (`ModelPicker.tsx`'s `choose`, `hover` and `handleKeyDown`), and its reads: the
//! computer's CLI status, the Project's accounts, the starred models.

use rune::{Key, KeyEvent, Tx};
use serde_json::{Value, json};

use super::cli;
use super::state::Accounts;
use super::{Rows, rows};
use crate::app::State;
use crate::logic::model_pins::{effort_pick, picker_effort, picker_efforts, pin_key, toggle_pin};
use crate::settings::accounts::model::ScopeSnapshot;
use crate::workspace::chat::composer::{Composer, catalog};

pub fn row_key(key: &str) -> String {
    format!("composer/picker/row/{key}")
}

pub fn pin_button(key: &str) -> String {
    format!("composer/picker/pin/{key}")
}

pub fn effort_key(key: &str, level: &str) -> String {
    format!("composer/picker/effort/{key}/{level}")
}

impl Composer {
    /// The level the picker shows on `model`: the previewed one, else Ultra with Ultracode on, else the effort it takes.
    pub fn picker_level(&self, model: &catalog::ModelOption) -> Option<&'static str> {
        let key = pin_key(model);
        match &self.picker.preview {
            Some((previewed, level)) if *previewed == key => Some(level),
            _ => picker_effort(model, true, self.effort, self.ultracode),
        }
    }

    fn picker_selected(&self, model: &catalog::ModelOption) -> bool {
        model.provider == self.provider && model.id == self.model
    }
}

impl State {
    /// The computer and Project path the picker's account chip and CLI status read.
    fn picker_target(&self) -> (String, Option<String>) {
        let c = &self.composer;
        if let Some(chat) = &c.chat {
            let key = chat.scope.as_str();
            let path = key.split_once('|').map_or(key, |(_, path)| path);
            return (chat.scope.computer().to_owned(), Some(path.to_owned()));
        }
        match c.new_chat.as_ref().and_then(|tray| tray.projects.get(tray.project)) {
            Some(project) => (project.computer.to_string(), Some(project.path.to_string())),
            None => (crate::data::LOCAL.to_owned(), None),
        }
    }

    /// The model chip: opens the picker on the Chat's provider with an empty search, or closes it.
    pub fn composer_toggle_picker(&mut self, tx: &mut Tx) {
        let open = self.surfaces.is_open(crate::workspace::chat::composer::bar::MODEL_CHIP);
        self.surfaces.toggle(crate::workspace::chat::composer::bar::MODEL_CHIP);
        if open {
            return;
        }
        tx.focus(super::SEARCH, true);
        self.picker_load();
    }

    /// A picker just opened: its search empty, the stars read, the CLI status and accounts asked for.
    pub fn picker_load(&mut self) {
        let cli = self.composer.picker.cli.take();
        let pins = crate::logic::model_pins::parse_pins(&self.source.model_pins());
        self.composer.picker = super::PickerState { cli, pins, ..Default::default() };
        self.picker_read_cli();
        self.picker_read_accounts(false);
    }

    /// `agent:cli-status` on the picker's computer: at open and on Check again.
    pub fn picker_read_cli(&mut self) {
        let (computer, _) = self.picker_target();
        self.settings_request("composer/picker/cli", &computer, "agent:cli-status", json!([]), |s, answer| {
            if let Ok(value) = answer {
                s.composer.picker.cli = Some(cli::read(&value));
            }
        });
    }

    /// `accounts:scope` for the Project (`getProjectAccounts`).
    pub fn picker_read_accounts(&mut self, refresh: bool) {
        let (computer, path) = self.picker_target();
        let Some(path) = path else {
            self.composer.picker.accounts = Accounts::default();
            return;
        };
        let accounts = &mut self.composer.picker.accounts;
        if accounts.scope != path || accounts.computer != computer {
            *accounts = Accounts { computer: computer.clone(), scope: path.clone(), ..Default::default() };
        }
        let scope = path.clone();
        self.settings_request("composer/picker/accounts", &computer, "accounts:scope", json!([path, refresh]), move |s, answer| {
            let accounts = &mut s.composer.picker.accounts;
            if accounts.scope != scope {
                return;
            }
            match answer {
                Ok(value) => {
                    accounts.snapshot = Some(ScopeSnapshot::read(&value));
                    accounts.error = None;
                    accounts.warnings = warnings(&value);
                }
                Err(error) => accounts.error = Some(error.to_string()),
            }
        });
    }

    /// `assignProjectAccount`: `account` of `None` follows the computer default.
    pub fn picker_assign_account(&mut self, provider: &str, account: Option<String>) {
        let accounts = &mut self.composer.picker.accounts;
        if accounts.busy || accounts.scope.is_empty() {
            return;
        }
        accounts.busy = true;
        accounts.error = None;
        let (computer, scope, provider) = (accounts.computer.clone(), accounts.scope.clone(), provider.to_owned());
        let args = json!([scope, provider, account.map_or(Value::Null, Value::from)]);
        self.settings_request("composer/picker/assign", &computer, "accounts:assign", args, move |s, answer| {
            let accounts = &mut s.composer.picker.accounts;
            if accounts.scope != scope {
                return;
            }
            accounts.busy = false;
            match answer {
                Ok(value) => {
                    accounts.snapshot = Some(ScopeSnapshot::read(&value));
                    match value["cleanupWarning"].as_str().filter(|warning| !warning.is_empty()) {
                        Some(warning) => accounts.warnings.insert(provider, warning.to_owned()),
                        None => accounts.warnings.remove(&provider),
                    };
                }
                Err(error) => accounts.error = Some(error.to_string()),
            }
        });
    }

    /// The notice's Install, Reinstall or Update: `agent:update-cli`, then the lists are read again.
    pub fn picker_update_cli(&mut self, provider: &'static str) {
        if self.composer.picker.updating.is_some() {
            return;
        }
        self.composer.picker.updating = Some(provider);
        let (computer, _) = self.picker_target();
        let status = self.composer.picker.cli.as_ref().and_then(|all| all.get(provider));
        let version = cli::required_version(status).map_or(Value::Null, Value::from);
        self.settings_request("composer/picker/update", &computer, "agent:update-cli", json!([provider, version]), |s, answer| {
            s.composer.picker.updating = None;
            if answer.is_ok_and(|result| result["ok"] == true) {
                s.source.read_models_again();
                s.composer_models_again();
            }
            s.picker_read_cli();
        });
    }

    fn picker_clear_search(&mut self) {
        let picker = &mut self.composer.picker;
        let focused = picker.search.focused;
        picker.search = Default::default();
        picker.search.focused = focused;
        picker.active = None;
        picker.preview = None;
    }

    pub fn picker_show_favorites(&mut self) {
        self.composer.picker.adding = false;
        self.composer.picker.favorites = true;
        self.picker_clear_search();
    }

    pub fn picker_show_provider(&mut self, provider: &'static str) {
        self.composer.picker.adding = false;
        self.composer.picker.favorites = false;
        self.composer.picker.provider = Some(provider);
        self.picker_clear_search();
    }

    /// The row under the pointer takes the highlight and drops any preview.
    pub fn picker_hover(&mut self, key: &str) {
        let picker = &mut self.composer.picker;
        if picker.active.as_deref() != Some(key) {
            picker.active = Some(key.to_owned());
            picker.preview = None;
        }
    }

    /// Stars or unstars a model on this device.
    pub fn picker_toggle_pin(&mut self, provider: &str, id: &str) {
        let Some(model) = self.composer.models.iter().find(|model| model.provider == provider && model.id == id).copied() else { return };
        let pins = toggle_pin(&self.composer.picker.pins, &model);
        self.source.save_model_pins(json!(pins));
        self.composer.picker.pins = pins;
    }

    /// `choose`: the model at `level`, else at the level it shows. Closes the picker.
    pub fn composer_pick_model(&mut self, provider: &str, id: &str, level: Option<&'static str>) {
        let models = self.composer.models.clone();
        let Some(model) = models.iter().find(|model| model.provider == provider && model.id == id) else { return };
        let selected = self.composer.picker_selected(model);
        let picked = level.or_else(|| self.composer.picker_level(model));
        if !selected {
            self.select_model(model);
        }
        if let Some(picked) = picked.filter(|_| !model.efforts.is_empty()) {
            let (effort, ultra) = effort_pick(model, true, picked);
            self.composer.effort = Some(effort);
            if model.ultracode {
                self.composer.ultracode = ultra;
            }
        }
        self.composer.picker.preview = None;
        self.surfaces.close();
    }

    /// `selectModel`: takes the model; the effort stays when the model takes it.
    fn select_model(&mut self, model: &catalog::ModelOption) {
        let c = &mut self.composer;
        c.provider = model.provider;
        c.model = model.id;
        c.effort = catalog::effort_for(model, c.effort);
        c.fast &= model.fast_mode;
        c.ultracode &= model.ultracode;
    }

    /// A key in the picker's search.
    pub fn composer_picker_key(&mut self, key: &KeyEvent, tx: &mut Tx) -> bool {
        let picker = &self.composer.picker;
        if picker.adding {
            return false;
        }
        let Rows { models, .. } = rows(&self.composer);
        let searching = !picker.search.text.trim().is_empty();
        let at = picker.active.as_deref().and_then(|active| models.iter().position(|model| pin_key(model) == active));
        let n = models.len();
        match key.key {
            Key::Tab if !key.mods.shift => {
                let Some(model) = at.map(|at| models[at]) else { return false };
                let id = pin_key(&model);
                let level = self.composer.picker_level(&model).filter(|_| !picker_efforts(&model, true).is_empty());
                tx.focus(level.map_or_else(|| pin_button(&id), |level| effort_key(&id, level)), true);
                true
            }
            Key::Down | Key::Up => {
                if n > 0 {
                    let down = key.key == Key::Down;
                    let next = match at {
                        None if down => 0,
                        None => n - 1,
                        Some(at) if down => (at + 1) % n,
                        Some(at) => (at + n - 1) % n,
                    };
                    let id = pin_key(&models[next]);
                    tx.scroll_into_view(row_key(&id));
                    self.picker_hover(&id);
                }
                true
            }
            Key::Left | Key::Right if at.is_some() && !searching => {
                let model = models[at.unwrap_or_default()];
                let levels = picker_efforts(&model, true);
                let Some(current) = self.composer.picker_level(&model) else { return false };
                if levels.is_empty() {
                    return false;
                }
                let step: isize = if key.key == Key::Right { 1 } else { -1 };
                let from = levels.iter().position(|level| *level == current).map_or(-1, |at| at as isize);
                let index = (from + step).clamp(0, levels.len() as isize - 1) as usize;
                self.composer.picker.preview = Some((pin_key(&model), levels[index]));
                true
            }
            Key::Enter => {
                if let Some(model) = at.map(|at| models[at]).or_else(|| models.first().copied()) {
                    self.composer_pick_model(model.provider, model.id, None);
                }
                true
            }
            _ => false,
        }
    }
}

fn warnings(value: &Value) -> std::collections::BTreeMap<String, String> {
    value["cleanupWarnings"]
        .as_object()
        .into_iter()
        .flatten()
        .filter_map(|(provider, warning)| Some((provider.clone(), warning.as_str().filter(|warning| !warning.is_empty())?.to_owned())))
        .collect()
}
