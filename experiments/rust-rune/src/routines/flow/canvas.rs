//! The flow on a canvas (`FlowCanvas.tsx`, `FlowCanvasNodes.tsx`): the trigger and each step as a card, an If as a pill
//! with its Yes and Otherwise paths, the lines between them, an Add button on every line, and in a Run each step marked
//! with how it went.

use std::collections::HashMap;

use rune::{Color, El, Icon, Shape, Tx, col, el, row, text};
use rune_kit::{Menu, MenuItem};

use super::run::{Mark, state_icon};
use crate::app::State;
use crate::data::routines::{Branch, FieldType, FlowStep, StepBody, StepKind, StepRun, StepStatus};
use crate::icons::{self, IconSize};
use crate::logic::routines::graph::{Edge, EdgeKind, Graph, NodeKind, Point, RunPath, Sizes, layout_flow, run_path};
use crate::logic::routines::ops::{STEP_TYPES, Where, condition_text, find_step, step_reads, step_title};
use crate::theme::elevation::{shadow_card, shadow_raised, with_shadows};
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CHIP, RADIUS_CONTROL, RADIUS_WINDOW};
use crate::theme::typography::{CODE_TEXT, MEDIUM, REGULAR, SEMIBOLD, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::theme::{Look, Theme};
use crate::ui::overlay::menu::menu;
use crate::ui::overlay::{Access, Layer, Spot};
use crate::ui::scroll::scroll_area;

/// The canvas's height: `calc(100vh - 280px)` in the default window, never under 480.
pub const HEIGHT: f32 = 540.0;
const PAD_X: f32 = 72.0;
const PAD_TOP: f32 = 40.0;
const CORNER: f32 = 8.0;
const ACCESS: Access<State> = |s| &mut s.surfaces;

/// `STEP_LOOK`: a step type's glyph and tile; `None` is the trigger.
pub fn step_look(t: &Theme, kind: Option<StepKind>) -> (&'static Icon, Color, Color) {
    match kind {
        None => (&icons::ZAP, t.purple_tint, t.purple_ink),
        Some(StepKind::Agent) => (&icons::BOT, t.accent_tint, t.accent_ink),
        Some(StepKind::If) => (&icons::SPLIT, t.field, t.ink2),
        Some(StepKind::Ask) => (&icons::SECURITY_CHECK, t.orange_tint, t.orange_ink),
        Some(StepKind::Wait) => (&icons::HOURGLASS, t.purple_tint, t.purple_ink),
        Some(StepKind::PullRequest) => (&icons::GIT_PULL_REQUEST, t.green_tint, t.green_ink),
        Some(StepKind::LinearComment) => (&icons::MESSAGE_01, t.green_tint, t.green_ink),
    }
}

/// `FIELD_ICON`.
pub fn field_icon(ty: FieldType) -> &'static Icon {
    match ty {
        FieldType::Text => &icons::TEXT_FONT,
        FieldType::Choice => &icons::LEFT_TO_RIGHT_LIST_BULLET,
        FieldType::YesNo => &icons::CHECKMARK_SQUARE_02,
        FieldType::Number => &icons::HASHTAG,
        FieldType::Link => &icons::LINK_01,
    }
}

/// `StepTile`: the 32 tile of a step type.
pub fn tile(look: Look, kind: Option<StepKind>) -> El {
    let (icon, fill, ink) = step_look(look.t, kind);
    el().size(32.0, 32.0).radius(RADIUS_CONTROL).fill(fill).center().child(icons::glyph(icon, IconSize::S16, ink))
}

/// What the canvas draws besides the steps.
pub struct Canvas<'a> {
    pub key: &'a str,
    pub steps: &'a [FlowStep],
    pub selected: Option<&'a str>,
    /// The Run drawn, by step id; `None` is the editor.
    pub run: Option<&'a HashMap<String, StepRun>>,
    pub mark: &'a dyn Fn(&str) -> Option<Mark>,
    pub problems: &'a HashMap<String, String>,
    pub subtitle: &'a dyn Fn(&FlowStep) -> String,
    pub trigger: (String, String, Vec<(String, String, FieldType)>),
}

struct Ctx<'c, 'a> {
    s: &'c State,
    look: Look,
    c: &'c Canvas<'a>,
    path: Option<RunPath>,
    lit: Vec<String>,
    bad: Vec<String>,
    origin: (f32, f32),
}

impl Ctx<'_, '_> {
    fn edit(&self) -> bool {
        self.c.run.is_none()
    }

    fn at(&self, x: f32, y: f32) -> (f32, f32) {
        (x + self.origin.0, y + self.origin.1)
    }

    fn reached(&self, id: &str) -> bool {
        self.path.as_ref().is_some_and(|path| path.reached(id))
    }

    fn mark(&self, id: &str) -> Option<Mark> {
        (self.c.mark)(id).or_else(|| {
            self.reached(id).then(|| Mark { status: StepStatus::Done, state: None, text: String::new(), tone: self.look.t.ink3 })
        })
    }
}

fn add_key(prefix: &str, place: &Where) -> String {
    let index = place.index.map_or(String::new(), |i| i.to_string());
    format!("{prefix}/{}:{}:{index}", place.parent_id.as_deref().unwrap_or("top"), place.branch.map_or("", Branch::id))
}

fn path_heading(place: &Where) -> String {
    match (&place.parent_id, place.branch) {
        (None, _) => "Add a step here".into(),
        (Some(_), branch) => format!("Add to the {} path", branch.unwrap_or(Branch::Yes).label()),
    }
}

/// `AddButton` with its `AddStepMenu`: the step types, each with its tile and what it does.
fn add_button(s: &State, look: Look, prefix: &str, place: Where, heading: String, trigger: El, layer: &mut Layer) -> El {
    let key = add_key(prefix, &place);
    let spot = Spot::of(&s.surfaces, &key, &heading);
    let trigger = trigger.key(key.clone()).role("button").label(heading.clone()).no_window_drag();
    let (key, heading) = (key.clone(), heading.clone());
    let rows = move |mut m: Menu| {
        m = m.min_width(360.0).group_label(heading);
        for kind in STEP_TYPES {
            let where_ = place.clone();
            let item = MenuItem::new(kind.name)
                .key(format!("{key}/{}", kind.kind.id()))
                .description(kind.description)
                .lead(tile(look, Some(kind.kind)))
                .on_select_tx(move |s: &mut State, _: &mut Tx| {
                    s.surfaces.close();
                    s.flow_add(kind.kind, &where_);
                });
            m = m.item(item);
        }
        m
    };
    menu(look, spot, trigger, rows, ACCESS, layer)
}

/// `StepMenu`: Move up, Move down and Delete for step `id`.
pub fn step_menu(s: &State, look: Look, key: &str, id: &str, name: &str, can: (bool, bool), layer: &mut Layer) -> El {
    let t = look.t;
    let label = format!("Actions for {name}");
    let spot = Spot::of(&s.surfaces, key, &label);
    let open = spot.open;
    let mut trigger = row()
        .key(key)
        .role("button")
        .label(label.clone())
        .size(28.0, 28.0)
        .center()
        .radius(RADIUS_CONTROL)
        .no_window_drag()
        .child(icons::glyph(&icons::MORE_HORIZONTAL, IconSize::S16, if open { t.ink } else { t.ink3 }));
    trigger = if open { trigger.fill(t.hover2) } else { trigger.hover(t.hover2) };
    let (key, id) = (key.to_string(), id.to_string());
    let rows = move |mut m: Menu| {
        m = m.min_width(180.0);
        let moves: [(&str, &str, &'static Icon, bool, i32); 2] =
            [("up", "Move up", &icons::ARROW_UP_01, can.0, -1), ("down", "Move down", &icons::ARROW_DOWN_01, can.1, 1)];
        for (action, words, icon, allowed, by) in moves {
            let id = id.clone();
            m = m.item(
                MenuItem::new(words)
                    .key(format!("{key}/{action}"))
                    .lead(icons::glyph(icon, IconSize::S16, t.ink2))
                    .disabled(!allowed)
                    .on_select_tx(move |s: &mut State, _: &mut Tx| {
                        s.surfaces.close();
                        s.flow_move(&id, by);
                    }),
            );
        }
        m.item(
            MenuItem::new("Delete")
                .key(format!("{key}/delete"))
                .danger(true)
                .lead(icons::glyph(&icons::DELETE_02, IconSize::S16, t.red_ink))
                .on_select_tx(move |s: &mut State, _: &mut Tx| {
                    s.surfaces.close();
                    s.flow_remove(&id);
                }),
        )
    };
    menu(look, spot, trigger, rows, ACCESS, layer)
}

/// How many steps share the path at `place`.
pub fn siblings(steps: &[FlowStep], place: &Where) -> usize {
    match &place.parent_id {
        None => steps.len(),
        Some(parent) => find_step(steps, parent)
            .and_then(FlowStep::as_if)
            .map_or(0, |branching| branching.path(place.branch.unwrap_or(Branch::Yes)).len()),
    }
}

fn ports(cx: &Ctx, owner: &str, fields: &[(String, String, FieldType)], width: f32, top: f32) -> Option<El> {
    if fields.is_empty() {
        return None;
    }
    let t = cx.look.t;
    let mut list = row().key(format!("flow/ports/{owner}")).gap(4.0);
    for (name, label, ty) in fields.iter().take(4) {
        let reference = format!("{owner}.{name}");
        let lit = cx.lit.contains(&reference);
        let bad = cx.bad.contains(&reference);
        let (fill, ink, glyph) = if bad {
            (t.surface, t.red_ink, t.red_ink)
        } else if lit {
            (t.ink, t.surface, t.surface)
        } else {
            (t.surface, t.ink2, t.ink3)
        };
        let mut chip = row()
            .key(format!("flow/port/{reference}"))
            .h(20.0)
            .px(6.0)
            .gap(4.0)
            .center_y()
            .radius(RADIUS_CHIP)
            .fill(fill)
            .child(icons::glyph(field_icon(*ty), IconSize::S12, glyph))
            .child(text(label.clone()).font(rune::TextStyle { size: 11.0, ..CODE_TEXT }).color(ink).nowrap());
        if bad {
            chip = chip.border(1.0, t.red);
        } else if !lit {
            chip = chip.border(1.0, t.line_strong);
        }
        list = list.child(chip);
    }
    if fields.len() > 4 {
        list = list.child(
            row()
                .h(20.0)
                .px(6.0)
                .center_y()
                .radius(RADIUS_CHIP)
                .fill(t.surface)
                .border(1.0, t.line_strong)
                .child(text(format!("+{}", fields.len() - 4)).font(cx.look.ui(weight(TEXT_11, REGULAR))).color(t.ink3)),
        );
    }
    Some(row().absolute(-160.0, top - 10.0).w(width + 320.0).justify_center().child(list))
}

fn toolbar(cx: &Ctx, step: &FlowStep, place: &Where, layer: &mut Layer) -> Option<El> {
    if !cx.edit() || cx.c.selected != Some(step.id.as_str()) {
        return None;
    }
    let (s, look, t) = (cx.s, cx.look, cx.look.t);
    let button = |label: &str| {
        row()
            .h(24.0)
            .px(6.0)
            .gap(4.0)
            .center_y()
            .radius(RADIUS_CHIP)
            .hover(t.hover)
            .child(icons::glyph(&icons::PLUS_SIGN, IconSize::S12, t.ink2))
            .child(text(label.to_string()).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2).nowrap())
    };
    let mut bar = row().key(format!("flow/toolbar/{}", step.id)).gap(2.0).padding(2.0).center_y().radius(RADIUS_CONTROL).fill(t.surface);
    if let StepBody::If(branching) = &step.body {
        for branch in [Branch::Yes, Branch::Otherwise] {
            let at = Where::path(&step.id, branch, branching.path(branch).len());
            let heading = path_heading(&at);
            bar = bar.child(add_button(s, look, "flow/toolbar-add", at, heading, button(branch.label()), layer));
        }
    } else {
        let at = Where { index: Some(place.index.unwrap_or(0) + 1), ..place.clone() };
        bar = bar.child(add_button(s, look, "flow/toolbar-add", at, "Add a step after this one".into(), button("Add after"), layer));
    }
    let index = place.index.unwrap_or(0);
    let count = siblings(cx.c.steps, place);
    bar = bar.child(el().mx(2.0).size(1.0, 16.0).fill(t.line)).child(step_menu(
        s,
        look,
        &format!("flow/step-menu/{}", step.id),
        &step.id,
        &step.name,
        (index > 0, index + 1 < count),
        layer,
    ));
    Some(row().absolute(0.0, -16.0).w(Sizes::default().step.0 - 8.0).justify_end().child(with_shadows(bar, shadow_raised(t))))
}

fn select_handler(cx: &Ctx, id: &str) -> impl Fn(&mut State) + 'static {
    let id = id.to_string();
    let run = cx.c.run.is_some();
    move |s: &mut State| {
        if run {
            let shown = s.routines.current().and_then(|routine| super::shown_run(s, routine)).map(|run| run.id.clone());
            if let Some(shown) = shown {
                s.flow_select_run_step(&shown, &id);
            }
        } else {
            s.flow_select(&id);
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn card(cx: &Ctx, id: &str, kind: Option<StepKind>, title: String, subtitle: String, tone: Color, trailing: Vec<El>) -> El {
    let t = cx.look.t;
    let mark = cx.mark(id);
    let dim = !cx.edit()
        && mark.as_ref().is_none_or(|mark| matches!(mark.status, StepStatus::Pending | StepStatus::NotTaken | StepStatus::NotRun));
    let (icon, fill, ink) = step_look(t, kind);
    let waiting = mark.as_ref().is_some_and(|mark| {
        mark.status == StepStatus::Waiting
            && mark.state.as_ref().and_then(|state| state.approval.as_ref()).is_some_and(|approval| approval.decision.is_none())
    });
    let ring = match mark.as_ref().map(|mark| mark.status) {
        Some(StepStatus::Failed) => Some(t.red),
        _ if waiting => Some(t.orange),
        _ if cx.c.selected == Some(id) => Some(t.ink),
        _ => None,
    };
    let mut body = row()
        .key(format!("{}/node/{id}", cx.c.key))
        .role("button")
        .label(title.clone())
        .checked(cx.c.selected == Some(id))
        .size(264.0, 64.0)
        .px(12.0)
        .gap(12.0)
        .center_y()
        .radius(RADIUS_CARD)
        .fill(t.surface)
        .no_window_drag()
        .focusable(true)
        .on_press(select_handler(cx, id))
        .child(el().size(32.0, 32.0).radius(RADIUS_CONTROL).fill(fill).center().child(icons::glyph(icon, IconSize::S16, ink)))
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .gap(2.0)
                .child(text(title).font(cx.look.ui(weight(TEXT_13, SEMIBOLD))).color(t.ink).truncate())
                .child(text(subtitle).font(cx.look.ui(weight(TEXT_12, REGULAR))).color(tone).truncate()),
        )
        .children((!trailing.is_empty()).then(|| row().gap(4.0).center_y().children(trailing)));
    if let Some(ring) = ring {
        body = body.border(2.0, ring);
    }
    body = with_shadows(body, shadow_card(t));
    if dim {
        body = body.opacity(0.4);
    }
    body
}

fn problem_icon(look: Look, problem: &str) -> El {
    el().size(20.0, 20.0).center().role("img").label(problem.to_string()).help(problem.to_string()).child(icons::glyph(
        &icons::ALERT_02,
        IconSize::S16,
        look.t.red_ink,
    ))
}

fn trigger_node(cx: &Ctx) -> El {
    let t = cx.look.t;
    let (title, subtitle, fields) = &cx.c.trigger;
    let mark = cx.mark("trigger");
    let words = mark.as_ref().map_or(subtitle.clone(), |mark| mark.text.clone());
    let trailing = mark.iter().map(|_| state_icon(cx.look, StepStatus::Done)).collect();
    let fields: Vec<(String, String, FieldType)> =
        fields.iter().map(|(reference, label, ty)| (reference.trim_start_matches("trigger.").to_string(), label.clone(), *ty)).collect();
    el().size(264.0, 64.0)
        .child(text("Trigger").absolute(2.0, -20.0).font(cx.look.ui(weight(TEXT_11, MEDIUM))).color(t.ink3))
        .child(card(cx, "trigger", None, title.clone(), words, t.ink3, trailing))
        .children(ports(cx, "trigger", &fields, 264.0, 64.0))
}

fn step_node(cx: &Ctx, step: &FlowStep, place: &Where, layer: &mut Layer) -> El {
    let t = cx.look.t;
    let mark = cx.mark(&step.id);
    let problem = if cx.edit() { cx.c.problems.get(&step.id) } else { None };
    let mut trailing = Vec::new();
    if mark.as_ref().and_then(|mark| mark.state.as_ref()).is_some_and(|state| state.receipt.is_some()) {
        trailing.push(el().size(20.0, 20.0).center().role("img").label("Receipt kept").child(icons::glyph(
            &icons::INVOICE_03,
            IconSize::S14,
            t.green_ink,
        )));
    }
    if let Some(mark) = &mark {
        trailing.push(state_icon(cx.look, mark.status));
    }
    if let Some(problem) = problem {
        trailing.push(problem_icon(cx.look, problem));
    }
    let title = Some(step_title(step)).filter(|title| !title.is_empty()).unwrap_or_else(|| "Untitled step".into());
    let (subtitle, tone) = match &mark {
        Some(mark) => (mark.text.clone(), mark.tone),
        None => ((cx.c.subtitle)(step), t.ink3),
    };
    let fields: Vec<(String, String, FieldType)> = step
        .as_agent()
        .map(|agent| {
            agent
                .output
                .iter()
                .map(|field| (field.name.clone(), if field.name.is_empty() { "field".into() } else { field.name.clone() }, field.ty))
                .collect()
        })
        .unwrap_or_default();
    let hide_ports = !cx.edit() && mark.as_ref().is_none_or(|mark| mark.status == StepStatus::NotTaken);
    el().size(264.0, 64.0)
        .child(card(cx, &step.id, Some(step.kind()), title, subtitle, tone, trailing))
        .children(if hide_ports { None } else { ports(cx, &step.id, &fields, 264.0, 64.0) })
        .children(toolbar(cx, step, place, layer))
}

fn condition_node(cx: &Ctx, step: &FlowStep, place: &Where, layer: &mut Layer) -> El {
    let t = cx.look.t;
    let Some(branching) = step.as_if() else { return el() };
    let mark = cx.mark(&step.id);
    let problem = if cx.edit() { cx.c.problems.get(&step.id) } else { None };
    let dim = !cx.edit() && mark.as_ref().is_none_or(|mark| mark.status != StepStatus::Done);
    let name = if !step.name.is_empty() && step.name != "If" { step.name.clone() } else { condition_text(branching) };
    let mut pill =
        row()
            .key(format!("{}/node/{}", cx.c.key, step.id))
            .role("button")
            .label(name.clone())
            .checked(cx.c.selected == Some(step.id.as_str()))
            .h(40.0)
            .max_w(360.0)
            .pl(6.0)
            .pr(14.0)
            .gap(8.0)
            .center_y()
            .radius(20.0)
            .fill(t.surface)
            .no_window_drag()
            .focusable(true)
            .on_press(select_handler(cx, &step.id))
            .child(el().size(28.0, 28.0).radius(14.0).fill(t.field).center().child(icons::glyph(&icons::SPLIT, IconSize::S14, t.ink2)))
            .child(text(name).font(cx.look.ui(weight(TEXT_13, SEMIBOLD))).color(t.ink).truncate().min_w(0.0))
            .children((!branching.field.is_empty()).then(|| {
                text(branching.field.clone()).font(rune::TextStyle { size: 12.0, ..CODE_TEXT }).color(t.ink3).truncate().min_w(0.0)
            }))
            .children(mark.as_ref().filter(|mark| mark.status == StepStatus::Done).map(|_| state_icon(cx.look, StepStatus::Done)))
            .children(problem.map(|problem| problem_icon(cx.look, problem)));
    if cx.c.selected == Some(step.id.as_str()) {
        pill = pill.border(2.0, t.ink);
    }
    pill = with_shadows(pill, shadow_card(t));
    if dim {
        pill = pill.opacity(0.4);
    }
    let inner = el().child(pill).children(toolbar(cx, step, place, layer));
    row().size(264.0, 40.0).justify_center().child(inner)
}

fn path_node(cx: &Ctx, id: &str, kind: NodeKind, count: usize, place: Option<&Where>, layer: &mut Layer) -> El {
    let t = cx.look.t;
    let fold = id.split_once(':').map_or(String::new(), |(_, key)| key.to_string());
    let dim = !cx.edit() && !cx.reached(id);
    let shape = |e: El| {
        let e = e.size(168.0, 28.0).px(12.0).gap(6.0).center().radius(14.0).fill(t.surface).border(1.0, t.line_strong).no_window_drag();
        if dim { e.opacity(0.4) } else { e }
    };
    let words = |label: String, ink: Color| text(label).font(cx.look.ui(weight(TEXT_12, MEDIUM))).color(ink).nowrap();
    if kind == NodeKind::Collapsed {
        let label = if count == 1 { "1 step".to_string() } else { format!("{count} steps") };
        return shape(row())
            .key(format!("flow/collapsed/{fold}"))
            .role("button")
            .label(label.clone())
            .hover(t.hover)
            .on_press(move |s: &mut State| toggle_fold(s, &fold))
            .child(words(label, t.ink3))
            .child(icons::glyph(&icons::ARROW_DOWN_01, IconSize::S12, t.ink3));
    }
    match place.filter(|_| cx.edit()) {
        None => shape(row()).key(format!("flow/empty-path/{fold}")).border_dash(4.0, 3.0).child(words("Goes straight on".into(), t.ink3)),
        Some(place) => {
            let trigger = shape(row())
                .border_dash(4.0, 3.0)
                .hover(t.hover)
                .child(icons::glyph(&icons::PLUS_SIGN, IconSize::S12, t.ink3))
                .child(words("Add a step, or skip".into(), t.ink3));
            add_button(cx.s, cx.look, "flow/add", place.clone(), path_heading(place), trigger, layer)
        }
    }
}

pub fn toggle_fold(s: &mut State, key: &str) {
    let folded = &mut s.routines.flow.folded;
    if !folded.remove(key) {
        folded.insert(key.to_string());
    }
}

fn quad(points: &mut Vec<[f32; 2]>, from: [f32; 2], control: [f32; 2], to: [f32; 2]) {
    for i in 1..=6 {
        let k = i as f32 / 6.0;
        let a = (1.0 - k) * (1.0 - k);
        let b = 2.0 * (1.0 - k) * k;
        let c = k * k;
        points.push([a * from[0] + b * control[0] + c * to[0], a * from[1] + b * control[1] + c * to[1]]);
    }
}

/// `route`: down from a step, across with rounded corners, and down into the next.
fn route(edge: &Edge) -> Vec<[f32; 2]> {
    let (a, b) = (&edge.from, &edge.to);
    if (a.x - b.x).abs() < 1.0 {
        return vec![[a.x, a.y], [b.x, b.y]];
    }
    let d = if b.x > a.x { CORNER } else { -CORNER };
    let turn = match edge.kind {
        EdgeKind::Merge => b.y,
        EdgeKind::Path => a.y + 18.0,
        EdgeKind::Next => b.y - 18.0,
    };
    let mut points = vec![[a.x, a.y], [a.x, turn - CORNER]];
    quad(&mut points, [a.x, turn - CORNER], [a.x, turn], [a.x + d, turn]);
    if edge.kind == EdgeKind::Merge {
        points.push([b.x, turn]);
        points.push([b.x, b.y]);
    } else {
        points.push([b.x - d, turn]);
        quad(&mut points, [b.x - d, turn], [b.x, turn], [b.x, turn + CORNER]);
        points.push([b.x, b.y]);
    }
    points
}

fn wire(from: [f32; 2], to: [f32; 2]) -> Vec<[f32; 2]> {
    let bend = (-96.0f32).min(to[0] - from[0] - 64.0);
    let (c1, c2, end) = ([from[0] + bend, from[1] + 48.0], [to[0] - 120.0, to[1]], [to[0] - 4.0, to[1]]);
    (0..=24)
        .map(|i| {
            let k = i as f32 / 24.0;
            let m = 1.0 - k;
            let blend = |p: usize| m * m * m * from[p] + 3.0 * m * m * k * c1[p] + 3.0 * m * k * k * c2[p] + k * k * k * end[p];
            [blend(0), blend(1)]
        })
        .collect()
}

fn dashes(points: &[[f32; 2]], on: f32, off: f32) -> Vec<Vec<[f32; 2]>> {
    let mut out = Vec::new();
    let mut current = vec![points[0]];
    let (mut drawing, mut left) = (true, on);
    for pair in points.windows(2) {
        let (mut from, to) = (pair[0], pair[1]);
        let mut length = ((to[0] - from[0]).powi(2) + (to[1] - from[1]).powi(2)).sqrt();
        while length > left {
            let k = left / length;
            let cut = [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k];
            if drawing {
                current.push(cut);
                out.push(std::mem::take(&mut current));
            } else {
                current = vec![cut];
            }
            drawing = !drawing;
            length -= left;
            left = if drawing { on } else { off };
            from = cut;
        }
        left -= length;
        if drawing {
            current.push(to);
        }
    }
    if drawing && current.len() > 1 {
        out.push(current);
    }
    out
}

fn arrow(tip: [f32; 2], toward: [f32; 2]) -> Vec<[f32; 2]> {
    let (dx, dy) = (tip[0] - toward[0], tip[1] - toward[1]);
    let length = (dx * dx + dy * dy).sqrt().max(0.001);
    let (ux, uy) = (dx / length, dy / length);
    let back = [tip[0] - ux * 6.0, tip[1] - uy * 6.0];
    vec![[back[0] - uy * 3.0, back[1] + ux * 3.0], tip, [back[0] + uy * 3.0, back[1] - ux * 3.0]]
}

fn dot(shape: Shape, center: [f32; 2], radius: f32, color: Color) -> Shape {
    let points: Vec<[f32; 2]> = (0..16)
        .map(|i| {
            let a = i as f32 / 16.0 * std::f32::consts::TAU;
            [center[0] + radius * a.cos(), center[1] + radius * a.sin()]
        })
        .collect();
    shape.fill(points, color)
}

fn lines(cx: &Ctx, graph: &Graph, size: (f32, f32)) -> El {
    let t = cx.look.t;
    let shift = |p: &Point| {
        let (x, y) = cx.at(p.x, p.y);
        [x, y]
    };
    let mut shape = Shape::new().view_box(size.0, size.1);
    for edge in &graph.edges {
        let mut points = route(edge);
        for point in &mut points {
            let (x, y) = cx.at(point[0], point[1]);
            *point = [x, y];
        }
        let on = !cx.edit() && cx.reached(&edge.from.id) && cx.reached(&edge.to.id);
        let off = !cx.edit() && !on;
        let color = if on {
            t.green
        } else if off {
            t.line_strong.alpha(t.line_strong.a * 0.6)
        } else {
            t.line_strong
        };
        let width = if on { 2.0 } else { 1.5 };
        if off {
            for dash in dashes(&points, 4.0, 4.0) {
                shape = shape.stroke(dash, width, color);
            }
        } else {
            shape = shape.stroke(points.clone(), width, color);
        }
        if edge.kind != EdgeKind::Merge && points.len() >= 2 {
            let tip = points[points.len() - 1];
            shape = shape.stroke(arrow(tip, points[points.len() - 2]), 1.5, if on { t.green } else { t.ink4 });
        }
    }
    if cx.edit() && graph.end.from.id != "trigger" {
        shape = shape.stroke(
            vec![
                shift(&Point { id: String::new(), x: 0.0, y: graph.end.from.y }),
                shift(&Point { id: String::new(), x: 0.0, y: graph.end.y - 2.0 }),
            ],
            1.5,
            t.line_strong,
        );
    }
    for merge in &graph.merges {
        let color = if !cx.edit() && !cx.reached(&merge.id) { t.ink4.alpha(t.ink4.a * 0.4) } else { t.ink4 };
        shape = dot(shape, shift(merge), 4.0, color);
    }
    if let Some(selected) = cx.c.selected.filter(|_| cx.edit()).and_then(|id| graph.node(id)) {
        let count = cx.lit.len() as f32;
        for (index, reference) in cx.lit.iter().enumerate() {
            let owner = reference.split('.').next().unwrap_or_default();
            let Some(source) = graph.node(owner) else { continue };
            let from = cx.at(source.x + source.width / 2.0, source.y + source.height + 10.0);
            let to = cx.at(selected.x, selected.y + selected.height / 2.0 + (index as f32 - (count - 1.0) / 2.0) * 8.0);
            let color = if cx.bad.contains(reference) { t.red } else { t.ink };
            for dash in dashes(&wire([from.0, from.1], [to.0, to.1]), 3.0, 4.0) {
                shape = shape.stroke(dash, 1.5, color);
            }
            shape = dot(shape, [to.0 - 4.0, to.1], 3.0, color);
        }
    }
    el().key(format!("{}/lines", cx.c.key)).absolute(0.0, 0.0).size(size.0, size.1).shape(shape).a11y_hidden()
}

fn fold_labels(cx: &Ctx, graph: &Graph) -> Vec<El> {
    let t = cx.look.t;
    let mut labels = Vec::new();
    for edge in graph.edges.iter().filter(|edge| edge.kind == EdgeKind::Path) {
        let Some(branch) = edge.branch else { continue };
        let key = format!("{}:{}", edge.from.id, branch.id());
        let taken = cx.path.as_ref().is_some_and(|path| path.took(&key));
        let decided = !cx.edit()
            && cx
                .path
                .as_ref()
                .is_some_and(|path| path.took(&format!("{}:yes", edge.from.id)) || path.took(&format!("{}:otherwise", edge.from.id)));
        let folded = graph.nodes.iter().any(|node| node.id == format!("collapsed:{key}"));
        let (x, y) = cx.at(edge.to.x, edge.from.y + 22.0);
        let ink = if taken { t.green_ink } else { t.ink2 };
        let mut pill = row()
            .key(format!("flow/path-label/{key}"))
            .role("button")
            .label(format!("{} the {} path", if folded { "Unfold" } else { "Fold" }, branch.label()))
            .expanded(!folded)
            .h(20.0)
            .px(8.0)
            .gap(2.0)
            .center_y()
            .radius(10.0)
            .fill(if taken { t.green_tint } else { t.field })
            .no_window_drag()
            .on_press({
                let key = key.clone();
                move |s: &mut State| toggle_fold(s, &key)
            })
            .child(text(branch.label()).font(cx.look.ui(weight(TEXT_11, SEMIBOLD))).color(ink).nowrap())
            .child(icons::glyph(if folded { &icons::ARROW_RIGHT_01 } else { &icons::ARROW_DOWN_01 }, IconSize::S12, ink));
        if !taken {
            pill = pill.hover(t.hover2);
        }
        if decided && !taken {
            pill = pill.opacity(0.5);
        }
        labels.push(row().absolute(x - 60.0, y - 10.0).w(120.0).justify_center().child(pill));
    }
    labels
}

fn add_spots(cx: &Ctx, graph: &Graph, layer: &mut Layer) -> Vec<El> {
    let t = cx.look.t;
    let mut spots = Vec::new();
    if !cx.edit() {
        return spots;
    }
    for edge in &graph.edges {
        let Some(place) = &edge.place else { continue };
        let (x, y) = match edge.kind {
            EdgeKind::Merge => (edge.from.x, edge.from.y + 16.0),
            EdgeKind::Path => (edge.to.x, edge.to.y - 16.0),
            EdgeKind::Next => (edge.to.x, (edge.from.y + edge.to.y) / 2.0),
        };
        let (x, y) = cx.at(x, y);
        let dot =
            row().size(16.0, 16.0).center().radius(8.0).fill(t.surface).border(1.0, t.line_strong).hover(t.hover).child(icons::glyph(
                &icons::PLUS_SIGN,
                IconSize::S12,
                t.ink4,
            ));
        spots.push(el().absolute(x - 8.0, y - 8.0).child(add_button(
            cx.s,
            cx.look,
            "flow/add",
            place.clone(),
            path_heading(place),
            dot,
            layer,
        )));
    }
    let (x, y) = cx.at(0.0, graph.end.y);
    let end = row()
        .h(28.0)
        .px(12.0)
        .gap(6.0)
        .center_y()
        .radius(14.0)
        .fill(t.surface)
        .border(1.0, t.line_strong)
        .border_dash(4.0, 3.0)
        .hover(t.hover)
        .child(text("+").font(cx.look.ui(weight(TEXT_12, REGULAR))).color(t.ink3))
        .child(text("Add a step").font(cx.look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).nowrap());
    spots.push(row().absolute(x - 100.0, y).w(200.0).justify_center().child(add_button(
        cx.s,
        cx.look,
        "flow/add-end",
        graph.end.place.clone(),
        "Add a step at the end".into(),
        end,
        layer,
    )));
    spots
}

/// The canvas: the flow laid out and centred, scrolling when it is taller than the box.
pub fn view(s: &State, look: Look, c: &Canvas, layer: &mut Layer) -> El {
    let t = look.t;
    let graph = layout_flow(c.steps, &s.routines.flow.folded, Sizes::default());
    let path = c.run.map(|state| run_path(c.steps, state));
    let selected_step = c.selected.and_then(|id| find_step(c.steps, id));
    let lit = if c.run.is_none() { selected_step.map(step_reads).unwrap_or_default() } else { Vec::new() };
    let problem = selected_step.and_then(|step| c.problems.get(&step.id));
    let bad = lit.iter().filter(|reference| problem.is_some_and(|problem| problem.contains(reference.as_str()))).cloned().collect();
    let width = graph.bounds.width + 2.0 * PAD_X;
    let bottom = (graph.end.y + 48.0).max(graph.bounds.y + graph.bounds.height);
    let height = bottom - graph.bounds.y + PAD_TOP + 40.0;
    let cx = Ctx { s, look, c, path, lit, bad, origin: (PAD_X - graph.bounds.x, PAD_TOP - graph.bounds.y) };
    let mut stage = el().key(format!("{}/stage", c.key)).size(width, height).child(lines(&cx, &graph, (width, height)));
    for node in &graph.nodes {
        let (x, y) = cx.at(node.x, node.y);
        let place = node.place.clone().unwrap_or_else(|| Where::top(0));
        let drawn = match (node.kind, &node.step) {
            (NodeKind::Trigger, _) => trigger_node(&cx),
            (NodeKind::Step, Some(step)) => step_node(&cx, step, &place, layer),
            (NodeKind::Condition, Some(step)) => condition_node(&cx, step, &place, layer),
            (kind @ (NodeKind::Empty | NodeKind::Collapsed), _) => path_node(&cx, &node.id, kind, node.count, node.place.as_ref(), layer),
            _ => continue,
        };
        stage = stage.child(drawn.absolute(x, y));
    }
    stage = stage.children(fold_labels(&cx, &graph)).children(add_spots(&cx, &graph, layer));
    let content = row().w_full().justify_center().child(stage);
    el().key(c.key)
        .role("group")
        .label(if c.run.is_some() { "Run" } else { "Steps" })
        .w_full()
        .h(HEIGHT)
        .radius(RADIUS_WINDOW)
        .fill(t.canvas)
        .clip_rounded(RADIUS_WINDOW)
        .child(scroll_area(look, &format!("{}/scroll", c.key), content, 0.0).w_full().h_full())
}
