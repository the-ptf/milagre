//! A task's Chat beside Angelo's page (`useChatPaneFrame` for the Orchestrator view): boxed like the side panel, in its
//! place, resizable from its left edge between 400 and 960. A task's Chat has `OrchestratorTaskHeader` over it: Back to
//! the tasks, the Project it was routed to (pressed, how it was routed), and Task actions (Stop, Re-route, the
//! sidebar, Delete task). Any other Chat, such as Angelo's own, has `RunChatHeader`'s title and Close.

use rune::{El, Tx, col, el, row, text};
use rune_kit::{Menu, MenuItem};
use serde_json::{Value, json};

use super::Task;
use super::side::{CHAT_RULE, EDGE, SidePanel, edge};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::elevation::{lifted, shadow_card};
use crate::theme::metrics::RADIUS_WINDOW;
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_12, TEXT_13, TEXT_15, weight};
use crate::ui::button::IconButton;
use crate::ui::overlay::menu::{icon_action, icon_box, menu};
use crate::ui::overlay::{Access, Layer, Spot};

const MENU: &str = "angelo/pane/menu";

/// `accountReason`.
fn account_reason(why: Option<&str>, account: Option<&str>) -> Option<String> {
    let Some(account) = account else { return why.map(str::to_string) };
    Some(match why {
        None => format!("Uses {account}"),
        Some(why) => {
            let mut chars = why.chars();
            let first = chars.next().map(|c| c.to_lowercase().collect::<String>()).unwrap_or_default();
            format!("Uses {account}: {first}{}", chars.as_str())
        }
    })
}

/// `routeReason`: why the router picked the Project, role, account and computer, one sentence each.
pub fn route_reason(task: &Task, here: &str, account: Option<&str>) -> String {
    let computer = task.reason.computer.clone().unwrap_or_else(|| format!("Runs on {}", task.computer.as_deref().unwrap_or(here)));
    let parts =
        [task.reason.project.clone(), task.reason.role.clone(), account_reason(task.reason.account.as_deref(), account), Some(computer)];
    let parts: Vec<String> = parts
        .into_iter()
        .flatten()
        .filter(|part| !part.is_empty())
        .map(|part| part.strip_suffix('.').unwrap_or(&part).to_string())
        .collect();
    format!("{}.", parts.join(". "))
}

/// `accountLabel`.
pub fn account_label(s: &State, id: Option<&str>) -> String {
    match id {
        None => "The Project's account".into(),
        Some(id) => {
            s.angelo.accounts.iter().find(|(known, _)| known == id).map_or_else(|| "Its own account".into(), |(_, label)| label.clone())
        }
    }
}

struct Reroute {
    id: String,
    project: Option<String>,
    role: String,
    projects: Vec<(String, String)>,
    roles: Vec<(String, String)>,
}

/// `RerouteRows` under the menu's Re-route back row.
fn reroute_rows(look: Look, access: Access<State>, r: Reroute, mut m: Menu) -> Menu {
    m = m
        .item(
            MenuItem::new("Re-route")
                .key(format!("{MENU}/back"))
                .lead(icon_box(look, &icons::ARROW_LEFT_01))
                .on_select(|s: &mut State| s.angelo.rerouting = false),
        )
        .separator();
    let again = r.id.clone();
    m = m.item(
        icon_action(look, "Route it again", &icons::SHUFFLE, access, move |s: &mut State, _| s.angelo_reroute_with(&again, json!({})))
            .key(format!("{MENU}/again")),
    );
    m = m.separator().group_label("Project");
    for (i, (path, name)) in r.projects.into_iter().enumerate() {
        let id = r.id.clone();
        let checked = r.project.as_deref() == Some(path.as_str());
        m = m.item(MenuItem::new(name).key(format!("{MENU}/project/{i}")).checked(checked).on_select_tx(
            move |s: &mut State, _: &mut Tx| {
                s.surfaces.close();
                s.angelo_reroute_with(&id, json!({ "projectPath": path }));
            },
        ));
    }
    m = m.separator().group_label("Role");
    for (role, name) in r.roles {
        let id = r.id.clone();
        let checked = role == r.role;
        m = m.item(MenuItem::new(name).key(format!("{MENU}/role/{role}")).checked(checked).on_select_tx(
            move |s: &mut State, _: &mut Tx| {
                s.surfaces.close();
                s.angelo_reroute_with(&id, json!({ "role": role }));
            },
        ));
    }
    m
}

/// `TaskMenu`: Stop while it runs, Re-route (its Project, role, or again), the sidebar, Delete task.
fn task_menu(s: &State, look: Look, task: &Task, key: &str, layer: &mut Layer) -> El {
    let access: Access<State> = |s| &mut s.surfaces;
    let open = s.surfaces.is_open(MENU);
    let trigger = IconButton::new(format!("{MENU}-button"), &icons::MORE_HORIZONTAL, "Task actions").expanded(open).build(look);
    let id = task.id.clone();
    if s.angelo.rerouting && open {
        let reroute = Reroute {
            id,
            project: task.project.clone(),
            role: task.role.clone(),
            projects: s.angelo.projects.clone(),
            roles: s.angelo.snapshot.roles.iter().filter(|role| role.active).map(|role| (role.id.clone(), role.name.clone())).collect(),
        };
        let rows = move |m: Menu| reroute_rows(look, access, reroute, m.min_width(240.0));
        return menu(look, Spot::of(&s.surfaces, MENU, "Re-route"), trigger, rows, access, layer);
    }
    let running = s.sidebar.data.runs.get(key).is_some();
    let in_sidebar = s
        .task_scope(task)
        .zip(task.session)
        .and_then(|(scope, id)| scope.state.chat(id))
        .is_some_and(|chat| !chat.orchestrator.as_ref().is_some_and(|mark| mark.hidden));
    let rows = move |mut m: Menu| {
        m = m.min_width(240.0);
        if running {
            let stop = id.clone();
            m = m.item(
                icon_action(look, "Stop", &icons::STOP_CIRCLE, access, move |s: &mut State, _| s.angelo_stop(&stop))
                    .key(format!("{MENU}/stop")),
            );
        }
        m = m.item(
            MenuItem::new("Re-route")
                .key(format!("{MENU}/reroute"))
                .lead(icon_box(look, &icons::SHUFFLE))
                .shortcut("\u{203a}")
                .on_select(|s: &mut State| s.angelo.rerouting = true),
        );
        let shown = id.clone();
        let (icon, label) =
            if in_sidebar { (&icons::UNDO_02, "Take it out of the sidebar") } else { (&icons::PANEL_LEFT_OPEN, "Move to sidebar") };
        m = m.item(
            icon_action(look, label, icon, access, move |s: &mut State, _| s.angelo_show_in_sidebar(&shown, !in_sidebar))
                .key(format!("{MENU}/sidebar")),
        );
        m.separator().item(
            icon_action(look, "Delete task", &icons::DELETE_02, access, move |s: &mut State, _| {
                s.angelo_close_pane();
                s.angelo_delete(&id);
            })
            .danger(true)
            .key(format!("{MENU}/delete")),
        )
    };
    menu(look, Spot::of(&s.surfaces, MENU, "Task actions"), trigger, rows, access, layer)
}

fn why(s: &State, look: Look, task: &Task) -> El {
    let t = look.t;
    let font = look.ui(weight(TEXT_12, REGULAR));
    let account = account_label(s, task.account.as_deref());
    let mut line = row().key("angelo/pane/why/route").gap(6.0).center_y().min_w(0.0).child(crate::settings::angelo::look::mascot(
        look,
        14.0,
        &s.angelo.snapshot.color,
    ));
    if let Some(role) = s.angelo.snapshot.role(&task.role) {
        line = line.child(text(role.name.clone()).font(font).color(t.ink2)).child(text("\u{b7}").font(font).color(t.ink3));
    }
    line = line
        .child(text(super::route_label(s, task)).font(font).color(t.ink2).truncate().min_w(64.0).shrink())
        .child(text("\u{b7}").font(font).color(t.ink3))
        .child(text(account.clone()).font(font).color(t.ink2).truncate().min_w(48.0).shrink());
    let here = s.sidebar.data.computers.name_of(crate::data::LOCAL).to_string();
    let reason = route_reason(task, &here, Some(&account));
    col()
        .key("angelo/pane/why")
        .gap(4.0)
        .px(10.0)
        .pb(2.0)
        .child(line)
        .child(text(reason).key("angelo/pane/why/reason").font(font).color(t.ink3).wrap())
}

/// `OrchestratorTaskHeader`.
fn task_header(s: &State, look: Look, task: &Task, key: &str, layer: &mut Layer) -> El {
    let t = look.t;
    let project = s.angelo_project_name(task.project.as_deref());
    let open = s.angelo.why;
    let route = row()
        .key("angelo/pane/route")
        .role("button")
        .label(format!("Routed to {project}. Show how it was routed"))
        .expanded(open)
        .focusable(true)
        .h(28.0)
        .px(8.0)
        .gap(6.0)
        .center_y()
        .min_w(0.0)
        .shrink()
        .radius(14.0)
        .hover(t.hover)
        .on_press(|s: &mut State| s.angelo.why = !s.angelo.why)
        .child(text(project).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).truncate().min_w(0.0).shrink())
        .child(icons::glyph(if open { &icons::ARROW_UP_01 } else { &icons::ARROW_DOWN_01 }, IconSize::S12, t.ink3));
    let back = IconButton::new("angelo/pane/back", &icons::ARROW_LEFT_01, "Back to the tasks")
        .tooltip("Back to the tasks")
        .on_press(|s: &mut State, _: &mut Tx| s.angelo_close_pane())
        .build(look);
    let top = row().gap(4.0).center_y().w_full().child(back).child(route).child(el().grow(1.0)).child(task_menu(s, look, task, key, layer));
    let header =
        col().key("angelo/pane/header").role("banner").label(task.title.clone()).w_full().gap(6.0).py(8.0).pr(8.0).pl(12.0).child(top);
    if open { header.child(why(s, look, task)) } else { header }
}

/// `RunChatHeader` for a Chat that isn't a task's: its title and Close.
fn chat_header(s: &State, look: Look, key: &str) -> El {
    let t = look.t;
    let title = crate::routines::chat_title(s, key).unwrap_or_else(|| s.model.info.title.to_string());
    row()
        .key("angelo/pane/header")
        .w_full()
        .gap(12.0)
        .center_y()
        .py(8.0)
        .pr(8.0)
        .pl(16.0)
        .child(text(title).font(look.ui(weight(TEXT_15, SEMIBOLD))).color(t.ink).truncate().grow(1.0).min_w(0.0).role("heading").level(2))
        .child(
            IconButton::new("angelo/pane/close", &icons::CANCEL_01, "Close")
                .tooltip("Close")
                .on_press(|s: &mut State, _: &mut Tx| s.angelo_close_pane())
                .build(look),
        )
}

/// The pane, right of the page.
pub fn view(s: &State, look: Look, layer: &mut Layer, key: &str) -> El {
    let t = look.t;
    let width = s.angelo.side.chat_width;
    let task = s.angelo.snapshot.tasks.iter().find(|task| s.task_chat_key(task).as_deref() == Some(key)).cloned();
    let header = match &task {
        Some(task) => task_header(s, look, task, key, layer),
        None => chat_header(s, look, key),
    };
    let frame = el().key("angelo/pane").role("complementary").label("Task Chat").w(width).h_full().fill(t.surface);
    let inner = col()
        .w_full()
        .h_full()
        .children(crate::workspace::backdrop::panel_grain(look))
        .child(header)
        .child(el().h(1.0).w_full().fill(t.line))
        .child(col().w_full().grow(1.0).min_h(0.0).child(crate::workspace::chat::card(s, look, layer)));
    col().pt(super::header::HEIGHT).pr(EDGE).pb(EDGE).h_full().child(lifted(frame, RADIUS_WINDOW, shadow_card(t), inner).child(edge(
        "angelo/pane/resize",
        "Resize the task's Chat",
        width,
        CHAT_RULE.default,
        SidePanel::set_chat_width,
    )))
}

impl State {
    /// Re-route from the pane (`rerouteTask` after `followTask`): the pane closes, and the task's next Chat opens
    /// once it has one.
    pub fn angelo_reroute_with(&mut self, id: &str, change: Value) {
        let leaving = self.angelo.snapshot.tasks.iter().find(|task| task.id == id).and_then(|task| self.task_chat_key(task));
        self.angelo.follow = Some((id.to_string(), leaving));
        self.angelo_close_pane();
        self.angelo_task_call("orchestrator:task:reroute", json!([id, change]), "");
    }

    /// Task actions › Stop: the task's running turn.
    pub fn angelo_stop(&mut self, id: &str) {
        let Some(task) = self.angelo.snapshot.tasks.iter().find(|task| task.id == id) else { return };
        let Some((scope, chat)) = self.task_scope(task).map(|scope| scope.project.scope()).zip(task.session) else { return };
        let _ = crate::workspace::chat::composer::ready_now(self.source.interrupt(scope, chat));
    }
}
