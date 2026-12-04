//! The flow page's frame (`FlowPage.tsx`'s render): Back, the name with Flow and the Draft chip, the toolbar, the
//! subtitle, the tabs, the notices, and the Steps, Runs or Settings body.

use std::collections::HashMap;

use rune::{El, Tx, col, el, row, text};

use super::canvas::{self, Canvas, HEIGHT, siblings, step_menu};
use super::parts::{draft_chip, end_run, outline, publish_button};
use super::run::{self as run_view, Mark};
use super::{Tab, changes, flow_runs, problems, published, revision, run_step, shown_run, viewing_run, waiting_runs};
use crate::app::State;
use crate::data::routines::act::Act;
use crate::data::routines::{FlowStatus, FlowStep, Routine, Run};
use crate::icons::{self, IconSize};
use crate::logic::routines::flow_look::{run_issue_key, run_name, trigger_kind, trigger_sentence, trigger_title};
use crate::logic::routines::model_name;
use crate::logic::routines::ops::{Where, current_step, find_step, flatten, step_reads, step_subtitle, step_title, trigger_fields};
use crate::logic::routines::words::{can_run_now, clock, routine_problem, trigger_chip_text};
use crate::routines::editor::view::form;
use crate::routines::list::{inline_error, page_column, page_scroll};
use crate::routines::page::hook_url;
use crate::routines::runs;
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CHIP, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_11, TEXT_12, TEXT_13, TEXT_22, weight};
use crate::ui::button::{IconButton, IconSide};
use crate::ui::overlay::Layer;
use crate::ui::scroll::scroll_area;

pub const SCROLL: &str = "flow/scroll";
const SIDE: f32 = 340.0;
const NO_STEPS: &str = "Add at least one step to test or publish";

fn back(look: Look) -> El {
    let t = look.t;
    row()
        .key("flow/back")
        .role("button")
        .label("Routines")
        .ml(-8.0)
        .h(28.0)
        .pl(6.0)
        .pr(8.0)
        .gap(6.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .hover(t.hover2)
        .focusable(true)
        .no_window_drag()
        .on_press(|s: &mut State| s.routine_back())
        .child(icons::glyph(&icons::ARROW_LEFT_02, IconSize::S14, t.ink2))
        .child(text("Routines").font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2).nowrap())
}

fn flow_chip(look: Look) -> El {
    let t = look.t;
    row()
        .key("flow/chip")
        .h(24.0)
        .px(8.0)
        .gap(4.0)
        .center_y()
        .radius(RADIUS_CHIP)
        .fill(t.accent_tint)
        .child(icons::glyph(&icons::WORKFLOW_SQUARE_03, IconSize::S12, t.accent_ink))
        .child(text("Flow").font(look.ui(weight(TEXT_12, MEDIUM))).color(t.accent_ink).nowrap())
}

fn revision_pill(look: Look, routine: &Routine) -> El {
    let t = look.t;
    let revision = revision(routine);
    let on = routine.enabled;
    let (fill, ink, dot) = if on { (t.green_tint, t.green_ink, t.green) } else { (t.field, t.ink2, t.ink4) };
    let words =
        if revision == 0 { "Off, not published".to_string() } else { format!("{}, revision {revision}", if on { "On" } else { "Off" }) };
    let tip = if revision == 0 {
        "Publish the flow before turning it on"
    } else if on {
        "Turn the flow off"
    } else {
        "Turn the flow on"
    };
    let mut pill = row()
        .key("flow/revision")
        .role("button")
        .label(words.clone())
        .checked(on)
        .aria_disabled(revision == 0)
        .help(tip)
        .h(24.0)
        .px(8.0)
        .gap(6.0)
        .center_y()
        .radius(12.0)
        .fill(fill)
        .focusable(true)
        .no_window_drag()
        .child(el().size(6.0, 6.0).radius(3.0).fill(dot).a11y_hidden())
        .child(text(words).font(look.ui(weight(TEXT_12, MEDIUM))).color(ink).nowrap());
    if !on {
        pill = pill.hover(t.hover2);
    }
    pill.on_press(move |s: &mut State| {
        if revision > 0 {
            s.flow_toggle();
        }
    })
}

fn run_actions(s: &State, look: Look, routine: &Routine, run: &Run, layer: &mut Layer) -> Vec<El> {
    let Some(flow) = &run.flow else { return Vec::new() };
    let mut found = Vec::new();
    if matches!(flow.status, FlowStatus::Running | FlowStatus::Waiting) {
        found
            .push(outline(look, "flow/pause", Some(&icons::PAUSE), "Pause Run", false, |s: &mut State, _: &mut Tx| s.flow_act(Act::Pause)));
    }
    if flow.status == FlowStatus::Paused {
        found.push(outline(look, "flow/resume", Some(&icons::PLAY), "Resume", false, |s: &mut State, _: &mut Tx| s.flow_act(Act::Resume)));
    }
    if matches!(flow.status, FlowStatus::Running | FlowStatus::Waiting | FlowStatus::Paused | FlowStatus::Failed) {
        found.push(end_run(s, look, &run_name(routine, run), layer));
    }
    found
}

fn toolbar(s: &State, look: Look, routine: &Routine, changes: &[String], problem: Option<&str>, layer: &mut Layer) -> El {
    let flow = &s.routines.flow;
    let mut bar = row().key("flow/toolbar").gap(8.0).center_y();
    if can_run_now(routine) && revision(routine) > 0 {
        let starting = flow.starting;
        bar = bar.child(outline(
            look,
            "flow/run-now",
            Some(&icons::PLAY),
            if starting { "Starting" } else { "Run now" },
            !routine.enabled || starting,
            |s: &mut State, _: &mut Tx| s.flow_run_now(),
        ));
    }
    bar = bar.child(revision_pill(look, routine));
    if flow.tab == Tab::Steps {
        let blocked = problem.map(str::to_string);
        let test = outline(look, "flow/test", Some(&icons::TEST_TUBE_01), "Test run", false, move |s: &mut State, _: &mut Tx| {
            if blocked.is_none() {
                s.flow_test();
            }
        });
        bar = bar.child(match problem {
            Some(problem) => test.opacity(0.4).aria_disabled(true).help(problem.to_string()),
            None => test,
        });
        bar = bar.child(publish_button(s, look, routine, changes, problem, layer));
    }
    if viewing_run(s, routine)
        && let Some(run) = shown_run(s, routine)
    {
        bar = bar.children(run_actions(s, look, routine, run, layer));
    }
    bar
}

fn runs_label(look: Look, count: usize, waiting: usize, ink: rune::Color) -> El {
    let t = look.t;
    row()
        .gap(4.0)
        .center_y()
        .child(text("Runs").font(look.ui(weight(TEXT_13, MEDIUM))).color(ink))
        .child(text(count.to_string()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink3))
        .children((waiting > 0).then(|| {
            row()
                .key("flow/waiting-badge")
                .ml(4.0)
                .h(20.0)
                .px(8.0)
                .center_y()
                .radius(10.0)
                .fill(t.orange_tint)
                .child(text(format!("{waiting} waiting")).font(look.ui(weight(TEXT_11, MEDIUM))).color(t.orange_ink).nowrap())
        }))
}

fn tabs(s: &State, look: Look, routine: &Routine) -> El {
    let t = look.t;
    let current = s.routines.flow.tab;
    let waiting = waiting_runs(routine).len();
    let mut list = row().key("flow/tabs").role("tablist").label("Flow").grow(1.0).gap(24.0);
    for (tab, id) in [(Tab::Steps, "steps"), (Tab::Runs, "runs"), (Tab::Settings, "settings")] {
        let on = tab == current;
        let ink = if on { t.ink } else { t.ink2 };
        let label = match tab {
            Tab::Steps => text("Steps").font(look.ui(weight(TEXT_13, MEDIUM))).color(ink),
            Tab::Runs => runs_label(look, routine.runs.len(), waiting, ink),
            Tab::Settings => text("Settings").font(look.ui(weight(TEXT_13, MEDIUM))).color(ink),
        };
        let mut item = el()
            .key(format!("flow/tab/{id}"))
            .role("tab")
            .label(if tab == Tab::Runs { format!("Runs {}", routine.runs.len()) } else { id[..1].to_uppercase() + &id[1..] })
            .checked(on)
            .focusable(true)
            .h(36.0)
            .center_y()
            .no_window_drag()
            .on_press(move |s: &mut State| s.flow_set_tab(tab))
            .child(label);
        if on {
            item = item.child(el().absolute(0.0, 35.0).w_full().h(2.0).radius(1.0).fill(t.ink).a11y_hidden());
        }
        list = list.child(item);
    }
    row().mt(16.0).w_full().border_sides([0.0, 0.0, 1.0, 0.0], t.line).child(list)
}

fn created(s: &State, look: Look, url: &str) -> El {
    let t = look.t;
    let here = s.sidebar.data.computers.name_of(crate::data::LOCAL);
    let words = format!("Flow created. Send POST requests to this URL. While {here} is away, the relay holds them for up to 24 hours.");
    col()
        .key("flow/created")
        .mt(16.0)
        .w_full()
        .gap(8.0)
        .px(16.0)
        .py(12.0)
        .radius(RADIUS_CARD)
        .border(1.0, t.line)
        .child(
            row().gap(8.0).child(text(words).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).grow(1.0).min_w(0.0).wrap()).child(
                IconButton::new("flow/created-dismiss", &icons::CANCEL_01, "Dismiss")
                    .size(IconSide::S24)
                    .on_press(|s: &mut State, _| s.routines.created_hook = None)
                    .build(look),
            ),
        )
        .child(hook_url(look, Some(url), "", s.routines.timers.is_copied(), None, None))
}

fn banner(s: &State, look: Look, routine: &Routine) -> Option<El> {
    let t = look.t;
    let viewing = viewing_run(s, routine).then(|| shown_run(s, routine).map(|run| run.id.clone())).flatten();
    let run = waiting_runs(routine).into_iter().find(|run| viewing.as_deref() != Some(run.id.as_str()))?;
    let name = run_name(routine, run);
    let issue = run_issue_key(run).map_or(String::new(), |key| format!(" ({key})"));
    let at = run.flow.as_ref().and_then(current_step).map_or("a step".to_string(), step_title);
    let id = run.id.clone();
    Some(
        row()
            .key("flow/waiting-banner")
            .mt(16.0)
            .w_full()
            .gap(12.0)
            .px(16.0)
            .py(12.0)
            .center_y()
            .radius(RADIUS_CARD)
            .fill(t.orange_tint)
            .child(icons::glyph(&icons::ALERT_02, IconSize::S16, t.orange_ink))
            .child(
                text(format!("{name}{issue} is waiting for you at {at}"))
                    .font(look.ui(weight(TEXT_13, REGULAR)))
                    .color(t.ink)
                    .grow(1.0)
                    .min_w(0.0)
                    .wrap(),
            )
            .child(
                text(format!("Show {name}"))
                    .key("flow/show-waiting")
                    .role("button")
                    .focusable(true)
                    .font(look.ui(weight(TEXT_13, SEMIBOLD)))
                    .color(t.orange_ink)
                    .nowrap()
                    .on_press(move |s: &mut State| s.flow_open_run(&id)),
            ),
    )
}

fn notices(s: &State, look: Look, routine: &Routine) -> Vec<El> {
    let t = look.t;
    let mut found = Vec::new();
    if let Some(problem) = routine_problem(routine) {
        found.push(
            row()
                .key("flow/problem")
                .mt(16.0)
                .w_full()
                .gap(8.0)
                .px(16.0)
                .py(12.0)
                .radius(RADIUS_CARD)
                .fill(t.red_tint)
                .child(icons::glyph(&icons::ALERT_02, IconSize::S16, t.red_ink).mt(1.0))
                .child(text(problem.to_string()).font(look.ui(weight(TEXT_13, REGULAR))).color(t.red_ink).grow(1.0).min_w(0.0).wrap()),
        );
    }
    if let Some(error) = s.routines.error.as_deref().or(s.routines.flow.error.as_deref()) {
        found.push(inline_error(look, "flow/error", error).mt(16.0));
    }
    if let Some((key, url)) = &s.routines.created_hook
        && key.id == routine.id
        && key.computer == routine.computer
    {
        found.push(created(s, look, url));
    }
    found.extend(banner(s, look, routine));
    found
}

/// `triggerCard`: the trigger's node, with the fields the steps read.
fn trigger_view(routine: &Routine, steps: &[FlowStep]) -> (String, String, Vec<(String, String, crate::data::routines::FieldType)>) {
    let reads: Vec<String> = flatten(steps).into_iter().flat_map(|entry| step_reads(entry.step)).collect();
    let fields = trigger_fields(trigger_kind(&routine.trigger))
        .into_iter()
        .filter(|field| reads.contains(&field.ref_))
        .map(|field| (field.ref_, field.label, field.ty))
        .collect();
    (trigger_title(&routine.trigger).to_string(), format!("Trigger, {}", trigger_chip_text(&routine.trigger, None)), fields)
}

fn subtitle_of(step: &FlowStep) -> String {
    step_subtitle(step, &|provider, id| model_name(provider, id))
}

fn side(look: Look, key: &str, content: El) -> El {
    scroll_area(look, key, col().w_full().child(content), 0.0).w(SIDE).h(HEIGHT)
}

fn step_status(routine: &Routine, step: &FlowStep) -> Option<&'static str> {
    match find_step(published(routine), &step.id) {
        None if revision(routine) > 0 => Some("new in this draft"),
        None => None,
        Some(before) if before == step => None,
        Some(_) => Some("edited in this draft"),
    }
}

fn inspector(s: &State, look: Look, routine: &Routine, problems: &[crate::logic::routines::ops::Problem], layer: &mut Layer) -> Option<El> {
    let steps = &s.routines.flow.steps;
    let selected = s.routines.flow.selected.as_deref()?;
    if selected == "trigger" {
        return Some(super::inspector::trigger(look, routine, &trigger_chip_text(&routine.trigger, None)));
    }
    let entry = flatten(steps).into_iter().find(|entry| entry.step.id == selected)?;
    let step = entry.step;
    let place = Where { parent_id: entry.parent_id.map(str::to_string), branch: entry.branch, index: Some(entry.index) };
    let count = siblings(steps, &place);
    let menu = step_menu(
        s,
        look,
        &format!("flow/inspector-menu/{}", step.id),
        &step.id,
        &step.name,
        (entry.index > 0, entry.index + 1 < count),
        layer,
    );
    let own: Vec<String> = problems
        .iter()
        .filter(|problem| problem.step_id.as_deref() == Some(step.id.as_str()))
        .map(|problem| problem.message.clone())
        .collect();
    let issue = flow_runs(routine).into_iter().find_map(run_issue_key);
    Some(super::inspector::step(s, look, routine, step, step_status(routine, step), &own, issue, menu, layer))
}

fn steps_body(s: &State, look: Look, routine: &Routine, problems: &[crate::logic::routines::ops::Problem], layer: &mut Layer) -> El {
    let flow = &s.routines.flow;
    let by_step: HashMap<String, String> =
        problems.iter().filter_map(|problem| problem.step_id.clone().map(|id| (id, problem.message.clone()))).rev().collect();
    let none = |_: &str| None::<Mark>;
    let c = Canvas {
        key: "flow/canvas",
        steps: &flow.steps,
        selected: flow.selected.as_deref(),
        run: None,
        mark: &none,
        problems: &by_step,
        subtitle: &subtitle_of,
        trigger: trigger_view(routine, &flow.steps),
    };
    let drawn = canvas::view(s, look, &c, layer).grow(1.0).min_w(0.0);
    let pane = inspector(s, look, routine, problems, layer).unwrap_or_else(el);
    row().key("flow/edit").w_full().gap(16.0).child(drawn).child(side(look, "flow/inspector-scroll", pane))
}

fn run_body(s: &State, look: Look, routine: &Routine, run: &Run, layer: &mut Layer) -> El {
    let Some(flow) = &run.flow else { return el() };
    let draft = routine.flow.as_ref().is_some_and(|info| info.def.draft.is_some()) && revision(routine) > 0;
    let step = run_step(s, run);
    let found: HashMap<String, Mark> = run_view::marks(look, routine, run, s.routines.now(), s.routines.zone()).into_iter().collect();
    let mark = move |id: &str| found.get(id).cloned();
    let no_problems = HashMap::new();
    let c = Canvas {
        key: "flow/run-canvas",
        steps: &flow.steps,
        selected: Some(step.as_str()),
        run: Some(&flow.state),
        mark: &mark,
        problems: &no_problems,
        subtitle: &subtitle_of,
        trigger: trigger_view(routine, &flow.steps),
    };
    col().key("flow/run-view").w_full().gap(12.0).child(run_view::bar(s, look, routine, run, draft, layer)).child(
        row().w_full().gap(16.0).child(canvas::view(s, look, &c, layer).grow(1.0).min_w(0.0)).child(side(
            look,
            "flow/run-inspector-scroll",
            run_view::inspector(s, look, routine, run, &step),
        )),
    )
}

fn runs_body(s: &State, look: Look, routine: &Routine, layer: &mut Layer) -> El {
    let t = look.t;
    if viewing_run(s, routine)
        && let Some(run) = shown_run(s, routine)
    {
        return run_body(s, look, routine, run, layer);
    }
    if routine.runs.is_empty() {
        let next = routine
            .next_run_at
            .filter(|_| routine.enabled)
            .map_or(String::new(), |at| format!(". Next Run {}", clock(at, s.routines.zone())));
        return text(format!("No Runs yet{next}")).key("flow/runs-empty").font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2);
    }
    runs::list(s, look, routine, &routine.runs, &crate::routines::unread_chats(s), true)
}

pub fn view(s: &State, routine: &Routine, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let flow = &s.routines.flow;
    let changes = changes(s, routine);
    let problems = problems(s, routine);
    let problem = if flow.steps.is_empty() { Some(NO_STEPS.to_string()) } else { problems.first().map(|problem| problem.message.clone()) };
    let wide = flow.tab == Tab::Settings || (flow.tab == Tab::Runs && !viewing_run(s, routine));
    let name_ink = if routine.enabled { t.ink } else { t.ink2 };
    let mut title = row()
        .gap(8.0)
        .center_y()
        .grow(1.0)
        .min_w(0.0)
        .child(
            text(routine.name.clone())
                .font(look.ui(weight(TEXT_22, SEMIBOLD)))
                .color(name_ink)
                .truncate()
                .min_w(0.0)
                .role("heading")
                .level(1),
        )
        .child(flow_chip(look));
    if flow.tab == Tab::Steps && revision(routine) > 0 && !changes.is_empty() {
        title = title.child(draft_chip(s, look, &changes, layer));
    }
    let computer = s.sidebar.data.computers.name_of(&routine.computer);
    let keep = match revision(routine) {
        0 => " Publish it to turn it on.".to_string(),
        n => format!(" Runs in progress keep revision {n}."),
    };
    let mut column = page_column("flow/page", if wide { 1040.0 } else { 1440.0 }, false)
        .child(row().child(back(look)))
        .child(row().key("flow/title").mt(12.0).w_full().gap(12.0).center_y().flex_wrap().child(title).child(toolbar(
            s,
            look,
            routine,
            &changes,
            problem.as_deref(),
            layer,
        )))
        .child(
            text(format!("{}. Runs on {computer}.{keep}", trigger_sentence(&routine.trigger)))
                .key("flow/subtitle")
                .mt(8.0)
                .font(look.ui(weight(TEXT_12, REGULAR)))
                .color(t.ink3)
                .w_full()
                .wrap(),
        )
        .child(tabs(s, look, routine))
        .children(notices(s, look, routine));
    let body = match flow.tab {
        Tab::Steps => steps_body(s, look, routine, &problems, layer),
        Tab::Runs => runs_body(s, look, routine, layer),
        Tab::Settings => match &s.routines.editor {
            Some(editor) => form(s, editor, look, layer, true),
            None => el(),
        },
    };
    column = column.child(col().key("flow/body").mt(20.0).w_full().child(body));
    page_scroll(look, SCROLL, column)
}
