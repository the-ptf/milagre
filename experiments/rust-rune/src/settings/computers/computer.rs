//! A paired computer's page (`ComputerSettings.tsx`): its name on this computer, Show in sidebar, how it is reached,
//! what lives there, its memory and disk, its update, Auto update and Remove.

use rune::{El, TextEdit, Tx, col, row, text, text_input};
use serde_json::{Value, json};

use super::model::{ComputerView, HostUpdate, no_desktop_update, route_line, seen_ago, short_date};
use super::resources::resource_row;
use super::this_mac::resource_computer;
use super::{Model, Update};
use crate::app::State;
use crate::platform::updates::UpdateStatus;
use crate::settings::Target;
use crate::settings::about::{AUTO_UPDATE, AUTO_UPDATE_HINT, install_note, update_description};
use crate::settings::devices::model::this_computer;
use crate::settings::nav::Section;
use crate::settings::rows::{check, group, page_title, setting};
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CONTROL;
use crate::theme::typography::{TEXT_11, TEXT_13};
use crate::ui::button::{Button, Size, Variant};

const REMOVE: &str = "computers/remove";

fn id_of(s: &State) -> Option<String> {
    match &s.settings.target {
        Target::Computer(id) => Some(id.clone()),
        _ => None,
    }
}

fn name_edit(s: &mut State) -> &mut TextEdit {
    &mut s.settings.pages.computers.name
}

impl State {
    /// Renames the computer on this one; empty or unchanged puts the name back.
    pub fn computer_rename(&mut self) {
        let Some(id) = id_of(self) else { return };
        let page = &self.settings.pages.computers;
        let Some(current) = page.computer(&self.settings.target).map(|c| c.name.clone()) else { return };
        let next = page.name.text.trim().to_owned();
        if next.is_empty() || next == current {
            self.settings.pages.computers.name = TextEdit::new(current);
            return;
        }
        let target = self.settings.target.clone();
        self.settings_request(
            format!("computers/rename/{id}"),
            crate::data::LOCAL,
            "computers:rename",
            json!([id, next]),
            move |s, answer| {
                if s.settings.target != target {
                    return;
                }
                let page = &mut s.settings.pages.computers;
                match answer {
                    Ok(list) => {
                        page.computers = ComputerView::read_list(&list);
                        page.error = None;
                    }
                    Err(error) => {
                        page.error = Some(error.to_string());
                        page.name = TextEdit::new(current);
                    }
                }
            },
        );
    }

    /// Remove, once confirmed: this computer forgets it, it comes back shown when paired again, and Phone & sharing
    /// opens. Cancel and Remove wait while the host forgets it.
    pub fn computer_remove(&mut self) {
        let Some(id) = id_of(self) else { return };
        if self.settings_loading(REMOVE) {
            return;
        }
        self.settings_request(REMOVE, crate::data::LOCAL, "computers:remove", json!([id.clone()]), move |s, answer| match answer {
            Ok(_) => {
                s.sidebar_set_computer_hidden(&id, false);
                if s.settings.target == Target::Computer(id) {
                    s.settings_go(Section::Devices, Target::None);
                }
            }
            Err(error) => {
                let page = &mut s.settings.pages.computers;
                page.error = Some(error.to_string());
                page.confirm_remove = false;
            }
        });
    }

    fn computer_update(&mut self, method: &str) {
        let Some(id) = id_of(self) else { return };
        self.settings.pages.computers.update_error = None;
        let target = self.settings.target.clone();
        self.settings_request(format!("computers/update/{id}"), &id, method, json!([]), move |s, answer| {
            if s.settings.target != target {
                return;
            }
            match answer {
                Ok(value) => s.settings.pages.computers.update = HostUpdate::read(&value).map_or(Update::NoApp, Update::Shown),
                Err(error) => s.settings.pages.computers.update_error = Some(error.to_string()),
            }
            super::ticks::arm_follow(s);
        });
    }

    /// Check for updates on the paired computer.
    pub fn computer_check_update(&mut self) {
        self.computer_update("app-update:check");
    }

    /// Install & restart on the paired computer.
    pub fn computer_install_update(&mut self) {
        self.settings.pages.computers.restarting = true;
        self.computer_update("app-update:install");
        super::ticks::arm_restart(self);
    }

    /// Auto update on the paired computer.
    pub fn computer_set_auto_update(&mut self, on: bool) {
        let Some(id) = id_of(self) else { return };
        let page = &mut self.settings.pages.computers;
        page.auto_update_error = None;
        page.auto_update = Some(on);
        let target = self.settings.target.clone();
        self.settings_request(format!("computers/auto-update/{id}"), &id, "app-update:auto:save", json!([on]), move |s, answer| {
            if s.settings.target != target {
                return;
            }
            let page = &mut s.settings.pages.computers;
            match answer {
                Ok(value) => page.auto_update = Some(value.get("autoUpdate") == Some(&Value::Bool(true))),
                Err(error) => {
                    page.auto_update = Some(!on);
                    page.auto_update_error = Some(error.to_string());
                }
            }
        });
    }
}

fn route_pill(look: Look, key: &str, state: &str) -> El {
    let t = look.t;
    let (fill, ink) = if state == "In use" { (t.green_tint, t.green_ink) } else { (t.hover, t.ink3) };
    row()
        .key(format!("settings/computers/route/{key}"))
        .h(20.0)
        .px(8.0)
        .radius(10.0)
        .fill(fill)
        .center_y()
        .child(text(state.to_string()).font(look.ui(TEXT_11)).color(ink))
}

fn name_field(look: Look) -> impl Fn(&TextEdit) -> El {
    move |edit: &TextEdit| {
        let t = look.t;
        let field = text_input(edit, look.ui(TEXT_13))
            .key("settings/computers/name")
            .label("Name")
            .caret(t.ink, t.accent.alpha(0.25))
            .color(t.ink)
            .single_line()
            .grow(1.0)
            .min_w(0.0)
            .on_edit(name_edit)
            .on_submit(|s: &mut State, _: &mut Tx| s.computer_rename())
            .on_focus_change(|s: &mut State, focused, _: &mut Tx| {
                if !focused {
                    s.computer_rename();
                }
            });
        row().w(220.0).h(30.0).px(10.0).center_y().radius(RADIUS_CONTROL).fill(t.field).border(1.0, t.line_strong).child(field)
    }
}

fn update_row(look: Look, s: &State, computer: &ComputerView, page: &Model) -> Option<El> {
    let name = &computer.name;
    let (label, description, control) = match &page.update {
        Update::Hidden if !page.restarting && page.update_error.is_none() => return None,
        Update::NoApp => ("Updates".to_string(), no_desktop_update(name), None),
        Update::Shown(update) => {
            let busy = page.restarting || update.busy();
            let words = [
                format!("{name} runs Milagre {}.", update.current),
                update_description(&update.update),
                install_note(&update.update).to_string(),
            ];
            let description = words.into_iter().filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ");
            let button = if update.update.status == UpdateStatus::Downloaded && !page.restarting {
                Button::new("settings/computers/update-install", "Install & restart")
                    .on_press(|s: &mut State, _| s.computer_install_update())
            } else {
                let restarting = page.restarting || update.update.status == UpdateStatus::Installing;
                Button::new("settings/computers/update-check", if restarting { "Restarting…" } else { "Check for updates" })
                    .disabled(busy)
                    .on_press(|s: &mut State, _| s.computer_check_update())
            };
            (
                update.available().unwrap_or_else(|| "Updates".into()),
                description,
                Some(button.variant(Variant::Secondary).size(Size::Sm).build(look)),
            )
        }
        Update::Hidden => ("Updates".to_string(), format!("Restarting Milagre on {name}."), None),
    };
    let description = page.update_error.clone().unwrap_or(description);
    Some(setting(look, s, &label, Some(&description), control.unwrap_or_else(col)))
}

fn status_line(computer: &ComputerView, page: &Model) -> String {
    let first = if computer.online() { "Connected".to_string() } else { route_line(computer, page.now) };
    let version = page.about.as_ref().and_then(|a| a.version.as_ref()).map(|v| format!("Milagre {v}"));
    let paired = computer.added_at.map(|at| format!("paired {}", short_date(at)));
    [Some(first), version, paired].into_iter().flatten().collect::<Vec<_>>().join(" · ")
}

fn on_computer(look: Look, s: &State, computer: &ComputerView, page: &Model) -> El {
    let name = &computer.name;
    let mut rows = Vec::new();
    if computer.online() {
        let (label, description) = match &page.about {
            Some(about) => {
                let n = about.projects.len();
                let listed = if n > 0 { format!("{}. ", about.projects.join(", ")) } else { String::new() };
                (
                    format!("{n} {}", if n == 1 { "Project" } else { "Projects" }),
                    Some(format!("{listed}Accounts and simulators stay on {name}.")),
                )
            }
            None => ("Reading…".into(), None),
        };
        rows.push(setting(look, s, &label, description.as_deref(), col()).key("settings/computers/projects"));
    } else {
        let seen = seen_ago(computer.last_seen, page.now).map(|ago| format!("Last seen {ago}."));
        rows.push(setting(look, s, &format!("{name} is offline"), seen.as_deref(), col()).key("settings/computers/projects"));
    }
    let resources = resource_computer(computer, page.now);
    rows.push(resource_row(look, s, &resources, page.resources.get(&computer.id)));
    if computer.online() {
        rows.extend(update_row(look, s, computer, page));
        if let Some(on) = page.auto_update {
            let description = page.auto_update_error.clone().unwrap_or_else(|| AUTO_UPDATE_HINT.into());
            rows.push(check(look, s, AUTO_UPDATE, Some(&description), on, |s, on| s.computer_set_auto_update(on)));
        }
    }
    group(look, s, Some(&format!("On {name}")), None, rows)
}

fn remove(look: Look, s: &State, computer: &ComputerView, page: &Model) -> El {
    let name = computer.name.clone();
    let here = this_computer();
    let description =
        format!("Its Chats leave this sidebar and {here} forgets its keys. Nothing changes on {name}; pair again with a new link.");
    let control = if page.confirm_remove {
        row()
            .gap(8.0)
            .child(
                Button::new("settings/computers/remove-cancel", "Cancel")
                    .variant(Variant::Secondary)
                    .size(Size::Sm)
                    .disabled(s.settings_loading(REMOVE))
                    .on_press(|s: &mut State, _| s.settings.pages.computers.confirm_remove = false)
                    .build(look),
            )
            .child(
                Button::new("settings/computers/remove-confirm", format!("Remove {name}"))
                    .variant(Variant::Danger)
                    .size(Size::Sm)
                    .disabled(s.settings_loading(REMOVE))
                    .on_press(|s: &mut State, _| s.computer_remove())
                    .build(look),
            )
    } else {
        Button::new("settings/computers/remove", "Remove")
            .variant(Variant::DangerGhost)
            .size(Size::Sm)
            .on_press(|s: &mut State, _| s.settings.pages.computers.confirm_remove = true)
            .build(look)
    };
    group(look, s, Some("Remove"), None, vec![setting(look, s, &format!("Remove {name}"), Some(&description), control)])
}

pub fn page(s: &State, look: Look) -> El {
    let t = look.t;
    let page = &s.settings.pages.computers;
    let Some(computer) = page.computer(&s.settings.target) else {
        return col()
            .w_full()
            .child(page_title(look, "Computer"))
            .child(text("This computer was removed.").font(look.ui(TEXT_13)).color(t.ink3).mt(24.0));
    };
    let here = this_computer();
    let hidden = s.sidebar.prefs.hidden_computers.contains(&computer.id);
    let id = computer.id.clone();
    let general = group(
        look,
        s,
        Some("General"),
        None,
        vec![
            setting(look, s, "Name", Some(&format!("Shown on its chats in the sidebar. Only on {here}.")), name_field(look)(&page.name)),
            check(
                look,
                s,
                "Show in sidebar",
                Some(&format!("{}'s Projects in the sidebar on {here}. It stays connected while hidden.", computer.name)),
                !hidden,
                move |s, show| s.sidebar_set_computer_hidden(&id, !show),
            ),
        ],
    );
    let lan = if computer.online() && computer.route.as_deref() == Some("lan") {
        "In use"
    } else if !computer.lan_routes.is_empty() {
        "Ready"
    } else {
        "Not available"
    };
    let relay = if computer.online() && computer.route.as_deref() == Some("relay") { "In use" } else { "Ready" };
    let lan_words = computer
        .lan_routes
        .first()
        .map_or_else(|| "Not reached on a shared network yet".to_string(), |r| format!("{r}, end-to-end encrypted"));
    let connection = group(
        look,
        s,
        Some("Connection"),
        None,
        vec![
            setting(look, s, "Same network", Some(&lan_words), route_pill(look, "lan", lan)),
            setting(
                look,
                s,
                "Relay",
                Some(&format!("{}, used away from that network", computer.relay_host)),
                route_pill(look, "relay", relay),
            ),
        ],
    );
    col()
        .w_full()
        .child(page_title(look, &computer.name))
        .child(text(status_line(computer, page)).key("settings/computers/status").font(look.ui(TEXT_13)).color(t.ink3).mt(4.0))
        .child(general)
        .child(connection)
        .child(on_computer(look, s, computer, page))
        .children(
            page.error.as_ref().map(|e| text(e.clone()).role("alert").font(look.ui(TEXT_13)).color(t.red_ink).mt(12.0).w_full().wrap()),
        )
        .child(remove(look, s, computer, page))
}
