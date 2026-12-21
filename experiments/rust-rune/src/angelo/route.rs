//! A task's routing row under its Chat's header (`TaskRouteDetails.tsx`): the role, the model and the computer as three
//! small chips; hovering or focusing one opens a card with what Angelo knew when it routed the task.

use rune::{El, Tx, col, el, row, text};
use rune_kit::{HoverCard, Placement};

use super::Task;
use super::pane::account_label;
use super::snapshot::room_facts;
use crate::app::State;
use crate::data::LOCAL;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CHIP;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::overlay::overlay_kit;

const CARD_WIDTH: f32 = 296.0;
const CLOSE_GRACE: f64 = 0.15;
const CLOSE_TIMER: &str = "angelo/route/close";

/// The outcomes a task can be required to reach (`TASK_OUTCOMES`).
pub const OUTCOMES: [(&str, &str); 3] = [
    ("pull-request", "Done once the task opens a verified PR"),
    ("merged", "Done once its PR is merged"),
    ("reply", "Done when the agent replies, for work that needs no PR"),
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Part {
    Role,
    Model,
    Computer,
}

impl Part {
    fn id(self) -> &'static str {
        match self {
            Part::Role => "role",
            Part::Model => "model",
            Part::Computer => "computer",
        }
    }
}

fn key(part: Part) -> String {
    format!("angelo/route/{}", part.id())
}

fn hover(s: &mut State, part: Part, on: bool, tx: &mut Tx) {
    if on {
        s.timers.cancel(CLOSE_TIMER);
        s.surfaces.open(&key(part));
    } else {
        s.timers.after(CLOSE_TIMER, CLOSE_GRACE, |s| s.angelo_route_close());
        tx.live_only();
    }
}

impl State {
    pub fn angelo_route_close(&mut self) {
        if [Part::Role, Part::Model, Part::Computer].into_iter().any(|part| self.surfaces.is_open(&key(part))) {
            self.surfaces.close();
        }
    }
}

fn lines(look: Look, lines: Vec<(String, Option<String>)>) -> Option<El> {
    let t = look.t;
    let shown: Vec<(String, String)> =
        lines.into_iter().filter_map(|(label, value)| Some((label, value.filter(|v| !v.is_empty())?))).collect();
    if shown.is_empty() {
        return None;
    }
    let mut list = col().gap(8.0).w_full();
    for (label, value) in shown {
        list = list.child(
            col()
                .key(format!("angelo/route/line/{label}"))
                .gap(2.0)
                .child(text(label).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3))
                .child(text(value).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).wrap()),
        );
    }
    Some(list)
}

fn section(look: Look, key: &str, label: String, body: El) -> El {
    col()
        .key(format!("angelo/route/{key}"))
        .gap(4.0)
        .child(text(label).font(look.ui(weight(TEXT_11, REGULAR))).color(look.t.ink3))
        .child(body)
}

fn chip(
    s: &State,
    look: Look,
    (part, label): (Part, String),
    chip: El,
    title: El,
    body: Vec<El>,
    layer: &mut crate::ui::overlay::Layer,
) -> El {
    let t = look.t;
    let id = key(part);
    let open = s.surfaces.is_open(&id);
    let button = row()
        .key(format!("{id}/chip"))
        .role("button")
        .label(label.clone())
        .expanded(open)
        .focusable(true)
        .h(24.0)
        .px(6.0)
        .gap(6.0)
        .center_y()
        .min_w(0.0)
        .shrink()
        .radius(RADIUS_CHIP)
        .hover(t.hover)
        .on_hover_change(move |s: &mut State, on: bool, tx: &mut Tx| hover(s, part, on, tx))
        .on_press(move |s: &mut State| s.surfaces.toggle(&key(part)))
        .child(chip);
    let button = if open { button.fill(t.hover) } else { button };
    let card = col().w(CARD_WIDTH - 16.0).gap(10.0).px(6.0).py(4.0).child(row().gap(6.0).center_y().min_w(0.0).child(title)).children(body);
    HoverCard::new(id)
        .label(label)
        .trigger(button)
        .child(card)
        .open(open)
        .placement(Placement::BottomStart)
        .width(CARD_WIDTH)
        .surface_fill(t.surface)
        .on_hover_tx(move |s: &mut State, on: bool, tx: &mut Tx| hover(s, part, on, tx))
        .build(&overlay_kit(look), layer)
        .w_fit()
}

/// `TaskRouteDetails`.
pub fn view(s: &State, look: Look, task: &Task, layer: &mut crate::ui::overlay::Layer) -> El {
    let t = look.t;
    let font = look.ui(weight(TEXT_12, REGULAR));
    let snapshot = &s.angelo.snapshot;
    let project = s.angelo_project_name(task.project.as_deref());
    let account = account_label(s, task.account.as_deref());
    let role = snapshot.role(&task.role);
    let role_name = role.map_or(task.role.clone(), |role| role.name.clone());
    let here = s.sidebar.data.computers.name_of(LOCAL).to_string();
    let computer = task.computer.clone().unwrap_or(here);
    let model = super::route_label(s, task);
    let dot = || text("\u{b7}").font(font).color(t.ink3);
    let mascot = |size| crate::settings::angelo::look::mascot(look, size, &snapshot.color);
    let offline = task.remote.as_deref().is_some_and(|id| s.sidebar.data.computers.is_offline(id));
    let mut route = row().key("angelo/route").gap(2.0).px(4.0).center_y().min_w(0.0);
    if !role_name.is_empty() {
        let mut body = Vec::new();
        if let Some(description) = role.map(|role| role.description.clone()).filter(|d| !d.is_empty()) {
            body.push(text(description).font(font).color(t.ink2).wrap());
        }
        let outcome = OUTCOMES.iter().find(|(id, _)| *id == task.outcome).map(|(_, words)| words.to_string());
        body.extend(lines(
            look,
            vec![
                ("Why this role".into(), task.reason.role.clone()),
                (if project.is_empty() { "Why this Project".into() } else { format!("Why {project}") }, task.reason.project.clone()),
                ("Done when".into(), outcome),
            ],
        ));
        if !task.checks.is_empty() {
            let count = task.checks.len();
            let mut list = col().gap(4.0);
            for check in &task.checks {
                list = list.child(
                    row()
                        .gap(6.0)
                        .child(text(if check.rule() { "Rule" } else { "Look" }).font(font).color(t.ink3))
                        .child(text(check.text.clone()).font(font).color(t.ink2).wrap().max_lines(2).min_w(0.0).shrink()),
                );
            }
            let label = if count == 1 { "1 check before it's done".to_string() } else { format!("{count} checks before it's done") };
            body.push(section(look, "checks", label, list));
        }
        route = route
            .child(chip(
                s,
                look,
                (Part::Role, format!("Role: {role_name}. Show what it will do")),
                row().gap(6.0).center_y().child(mascot(14.0)).child(text(role_name.clone()).font(font).color(t.ink2).truncate().shrink()),
                row()
                    .gap(6.0)
                    .center_y()
                    .child(mascot(16.0))
                    .child(text(role_name.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).truncate().shrink()),
                body,
                layer,
            ))
            .child(dot());
    }
    let model_label = |ink, face| {
        let mut line = row().gap(6.0).center_y().min_w(0.0);
        if let Some(provider) = &task.provider {
            line = line.child(crate::workspace::chat::composer::catalog::logo(provider, 12.0, ink));
        }
        line.child(text(model.clone()).font(face).color(ink).truncate().shrink())
    };
    route = route
        .child(chip(
            s,
            look,
            (Part::Model, format!("Model: {model}, on {account}. Show the account it uses")),
            model_label(t.ink2, font),
            model_label(t.ink, look.ui(weight(TEXT_13, MEDIUM))),
            lines(look, vec![("Account".into(), Some(account.clone())), ("At routing".into(), task.reason.account.clone())])
                .into_iter()
                .collect(),
            layer,
        ))
        .child(dot());
    let mut body = Vec::new();
    if !offline {
        let facts = room_facts(task.room.as_ref());
        if !facts.is_empty() {
            let mut wrap = row().gap(4.0).wrap();
            for (i, fact) in facts.into_iter().enumerate() {
                wrap = wrap.child(
                    el().key(format!("angelo/route/room/{i}"))
                        .px(6.0)
                        .py(2.0)
                        .radius(RADIUS_CHIP)
                        .fill(t.hover)
                        .child(text(fact).font(font).color(t.ink2).nowrap()),
                );
            }
            body.push(section(look, "room", "At routing".into(), wrap));
        }
    }
    body.extend(lines(look, vec![(if task.computer.is_some() { "Why there" } else { "Why here" }.into(), task.reason.computer.clone())]));
    let title_words = text(computer.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).truncate().shrink();
    route = route.child(chip(
        s,
        look,
        (Part::Computer, format!("Runs on {computer}. Show why")),
        row()
            .gap(6.0)
            .center_y()
            .child(icons::glyph(&icons::COMPUTER, IconSize::S14, t.ink2))
            .child(text(computer.clone()).font(font).color(t.ink2).truncate().max_w(144.0).shrink()),
        row()
            .gap(6.0)
            .center_y()
            .child(icons::glyph(&icons::COMPUTER, IconSize::S16, t.ink2))
            .child(title_words)
            .children(task.computer.is_none().then(|| text("this computer").font(font).color(t.ink3).nowrap())),
        body,
        layer,
    ));
    route
}
