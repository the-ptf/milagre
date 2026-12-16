//! A Routine's Runs (`RunList.tsx`): one section a day, Runs that did nothing folded into one line, a retried Run's
//! failed first try under it, an older day as one summary line until opened, and Show earlier days.

use std::collections::HashSet;

use rune::{El, Icon, col, el, row, text};

use super::list::section_label;
use super::row::TABULAR;
use crate::app::State;
use crate::data::routines::FlowStatus;
use crate::data::routines::{Attempt, Routine, Run, RunStatus};
use crate::icons::{self, IconSize};
use crate::logic::routines::ops::{flow_run_text, needs_answer};
use crate::logic::routines::words::{
    RunEntry, attempt_text, clock, day_summary, first_line, fold_text, fold_times, retry_note, run_days, run_title,
};
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CONTROL;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::motion::Press as _;
use crate::ui::spinner;

/// The days shown at first, and how many more Show earlier days adds.
pub const FIRST_DAYS: usize = 4;
pub const MORE_DAYS: usize = 7;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Tone {
    Muted,
    Orange,
    Red,
}

struct RunLook {
    icon: &'static Icon,
    spin: bool,
    tone: Tone,
    text: String,
    failed: bool,
}

fn run_look(run: &Run, routine_name: &str) -> RunLook {
    let plain = |icon, text| RunLook { icon, spin: false, tone: Tone::Muted, text, failed: false };
    if let Some(flow) = &run.flow {
        let text = format!("{} \u{b7} {}", run_title(run, routine_name), flow_run_text(flow, run.error.as_deref()));
        return match flow.status {
            FlowStatus::Running => RunLook { spin: true, ..plain(&icons::LOADING_03, text) },
            FlowStatus::Waiting if needs_answer(flow) => RunLook { tone: Tone::Orange, ..plain(&icons::PAUSE_CIRCLE, text) },
            FlowStatus::Waiting => plain(&icons::CLOCK_01, text),
            FlowStatus::Paused => plain(&icons::PAUSE, text),
            FlowStatus::Failed => RunLook { tone: Tone::Red, failed: true, ..plain(&icons::ALERT_02, text) },
            FlowStatus::Ended => plain(&icons::MINUS_SIGN_CIRCLE, text),
            FlowStatus::Done => plain(&icons::CHECKMARK_CIRCLE_02, text),
        };
    }
    let note = retry_note(run);
    let noted = |text: String| if note.is_empty() { text } else { format!("{text} \u{b7} {note}") };
    match run.status {
        RunStatus::Ended => {
            let words = first_line(run.error.as_deref()).map_or("Ended".to_string(), |reason| format!("Ended, {reason}"));
            plain(&icons::MINUS_SIGN_CIRCLE, noted(words))
        }
        RunStatus::Running => RunLook { spin: true, ..plain(&icons::LOADING_03, noted(run_title(run, routine_name))) },
        RunStatus::Failed => {
            let words = first_line(run.error.as_deref()).map_or("Failed".to_string(), |error| format!("Failed: {error}"));
            RunLook { tone: Tone::Red, failed: true, ..plain(&icons::ALERT_02, noted(words)) }
        }
        _ => plain(&icons::CHECKMARK_CIRCLE_02, noted(run_title(run, routine_name))),
    }
}

/// A folded Run's own line (`foldedLine`).
fn folded_line(s: &State, run: &Run) -> (&'static Icon, String) {
    if run.rejected {
        return (&icons::UNAVAILABLE, first_line(run.error.as_deref()).unwrap_or_else(|| "Refused".into()));
    }
    match run.status {
        RunStatus::Quiet => {
            let note = retry_note(run);
            let words = run.summary.as_deref().map(str::trim).filter(|s| !s.is_empty()).unwrap_or("Quiet").to_string();
            (&icons::MOON_02, if note.is_empty() { words } else { format!("{words} \u{b7} {note}") })
        }
        RunStatus::SkippedBusy => (&icons::NEXT, "Its Chat was busy".into()),
        _ => (&icons::CLOCK_01, format!("{} missed its time", s.sidebar.data.computers.name_of(crate::data::LOCAL))),
    }
}

/// The 20 box holding a row's 14 glyph, or the spinner.
fn glyph(look: Look, icon: &'static Icon, spin: bool, tone: Tone) -> El {
    let t = look.t;
    let ink = match tone {
        Tone::Muted => t.ink3,
        Tone::Orange => t.orange_ink,
        Tone::Red => t.red_ink,
    };
    let inner = if spin { spinner(t, 14.0) } else { icons::glyph(icon, IconSize::S14, ink) };
    el().size(20.0, 20.0).center().child(inner)
}

#[derive(Default)]
struct Line {
    key: String,
    time: String,
    text: String,
    muted: bool,
    red: bool,
    unread: bool,
    selected: bool,
    trailing: Option<&'static Icon>,
    press: Option<Press>,
    expanded: Option<bool>,
}

#[derive(Clone)]
enum Press {
    Chat(String),
    Flow(String),
    Fold(String),
}

fn line(look: Look, icon: El, shown: Line) -> El {
    let t = look.t;
    let ink = if shown.red {
        t.red_ink
    } else if shown.muted {
        t.ink2
    } else {
        t.ink
    };
    let font = look.ui(weight(TEXT_13, if shown.red || shown.muted { REGULAR } else { MEDIUM }));
    let mut e = row()
        .key(shown.key)
        .h(36.0)
        .w_full()
        .px(8.0)
        .gap(8.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .child(text(shown.time).font(look.ui(weight(TEXT_12, REGULAR)).features(TABULAR)).color(t.ink3).w(84.0).nowrap())
        .child(icon)
        .child(text(shown.text.clone()).font(font).color(ink).grow(1.0).min_w(0.0).truncate())
        .children(shown.unread.then(|| el().size(8.0, 8.0).radius(4.0).fill(t.accent).role("img").label("Unread")))
        .children(shown.trailing.map(|icon| icons::glyph(icon, IconSize::S14, t.ink3)));
    if shown.selected {
        e = e.fill(t.hover2);
    }
    if let Some(press) = shown.press {
        e = e.role("button").focusable(true).no_window_drag().hover(t.hover).press_now(t.hover2).on_press(
            move |s: &mut State| match &press {
                Press::Chat(key) => s.open_run_chat(key),
                Press::Flow(run) => s.flow_open_run(run),
                Press::Fold(key) => {
                    if !s.routines.expanded.remove(key) {
                        s.routines.expanded.insert(key.clone());
                    }
                }
            },
        );
        if let Some(open) = shown.expanded {
            e = e.expanded(open);
        }
    }
    e
}

fn unfold(open: bool) -> &'static Icon {
    if open { &icons::UNFOLD_LESS } else { &icons::UNFOLD_MORE }
}

struct Ctx<'a> {
    s: &'a State,
    look: Look,
    routine: &'a Routine,
    unread: &'a HashSet<String>,
    flow_runs: bool,
}

impl Ctx<'_> {
    fn selected(&self, chat: Option<&str>) -> bool {
        chat.is_some() && chat == self.s.routines.run_chat.as_deref()
    }

    fn attempts(&self, run: &Run) -> Vec<El> {
        run.attempts
            .iter()
            .map(|attempt: &Attempt| {
                let chat = attempt.chat_id.clone();
                line(
                    self.look,
                    glyph(self.look, &icons::ALERT_02, false, Tone::Muted),
                    Line {
                        key: format!("routine/run/{}/attempt/{}", run.id, attempt.ended_at),
                        text: attempt_text(attempt.model.as_deref(), attempt.effort.as_deref(), attempt.error.as_deref()),
                        muted: true,
                        selected: self.selected(chat.as_deref()),
                        trailing: chat.is_some().then_some(&icons::ARROW_RIGHT_01),
                        press: chat.map(Press::Chat),
                        ..Line::default()
                    },
                )
            })
            .collect()
    }

    fn entry(&self, entry: &RunEntry, out: &mut Vec<El>) {
        let zone = self.s.routines.zone();
        match entry {
            RunEntry::Run(run) => {
                let look_of = run_look(run, &self.routine.name);
                let flow = (run.flow.is_some() && self.flow_runs).then(|| run.id.clone());
                let chat = if flow.is_some() { None } else { run.chat_id.clone() };
                let press = flow.map(Press::Flow).or_else(|| chat.clone().map(Press::Chat));
                out.push(line(
                    self.look,
                    glyph(self.look, look_of.icon, look_of.spin, look_of.tone),
                    Line {
                        key: format!("routine/run/{}", run.id),
                        time: clock(run.started_at, zone),
                        text: look_of.text,
                        red: look_of.failed,
                        unread: chat.as_ref().is_some_and(|chat| self.unread.contains(chat)),
                        selected: self.selected(chat.as_deref()),
                        trailing: press.is_some().then_some(&icons::ARROW_RIGHT_01),
                        press,
                        ..Line::default()
                    },
                ));
                out.extend(self.attempts(run));
            }
            RunEntry::Fold(fold) => {
                let key = format!("fold:{}", fold.runs.last().map_or("", |run| run.id.as_str()));
                let open = self.s.routines.expanded.contains(&key);
                let icon = if fold.counts.quiet > 0 {
                    &icons::MOON_02
                } else if fold.counts.skipped > 0 {
                    &icons::NEXT
                } else {
                    &icons::CLOCK_01
                };
                out.push(line(
                    self.look,
                    glyph(self.look, icon, false, Tone::Muted),
                    Line {
                        key: format!("routine/{key}"),
                        time: fold_times(fold, zone),
                        text: fold_text(fold),
                        muted: true,
                        trailing: Some(unfold(open)),
                        press: Some(Press::Fold(key.clone())),
                        expanded: Some(open),
                        ..Line::default()
                    },
                ));
                if !open {
                    return;
                }
                for run in &fold.runs {
                    let (icon, words) = folded_line(self.s, run);
                    let chat = run.chat_id.clone().filter(|_| run.status == RunStatus::Quiet && !run.rejected);
                    out.push(line(
                        self.look,
                        glyph(self.look, icon, false, Tone::Muted),
                        Line {
                            key: format!("routine/run/{}", run.id),
                            time: clock(run.started_at, zone),
                            text: words,
                            muted: true,
                            unread: chat.as_ref().is_some_and(|chat| self.unread.contains(chat)),
                            selected: self.selected(chat.as_deref()),
                            trailing: chat.is_some().then_some(&icons::ARROW_RIGHT_01),
                            press: chat.map(Press::Chat),
                            ..Line::default()
                        },
                    ));
                    out.extend(self.attempts(run));
                }
            }
        }
    }
}

/// The list of `runs` (already filtered); `flow_runs` opens a flow Run on the Flow page instead of its Chat.
pub fn list(s: &State, look: Look, routine: &Routine, runs: &[Run], unread: &HashSet<String>, flow_runs: bool) -> El {
    let t = look.t;
    let now = s.routines.now();
    let days = run_days(runs, now, s.routines.zone());
    let ctx = Ctx { s, look, routine, unread, flow_runs };
    let mut column = col().key("routine/run-list").w_full().ml(-8.0).mr(-8.0);
    for (i, day) in days.iter().take(s.routines.shown_days.max(1)).enumerate() {
        let day_key = format!("day:{}", day.key);
        let open = day.recent || s.routines.expanded.contains(&day_key);
        let mut section = col().key(format!("routine/day/{}", day.key)).w_full().pt(if i == 0 { 0.0 } else { 12.0 });
        section = section.child(el().px(8.0).pb(4.0).child(section_label(look, &day.label).level(3)));
        if !day.recent {
            section = section.child(line(
                look,
                glyph(look, &icons::CALENDAR_03, false, Tone::Muted),
                Line {
                    key: format!("routine/day/{}/summary", day.key),
                    time: "All day".into(),
                    text: day_summary(&day.runs),
                    muted: true,
                    trailing: Some(unfold(open)),
                    press: Some(Press::Fold(day_key)),
                    expanded: Some(open),
                    ..Line::default()
                },
            ));
        }
        if open {
            let mut rows = Vec::new();
            for entry in &day.entries {
                ctx.entry(entry, &mut rows);
            }
            section = section.children(rows);
        }
        column = column.child(section);
    }
    let mut footer = row().key("routine/runs-footer").mt(16.0).px(8.0).gap(12.0).center_y();
    if days.len() > s.routines.shown_days {
        footer = footer.child(
            Button::new("routine/earlier", "Show earlier days")
                .variant(Variant::Secondary)
                .size(Size::Sm)
                .on_press(|s: &mut State, _| s.routines.shown_days += MORE_DAYS)
                .build(look),
        );
    }
    footer = footer
        .child(el().grow(1.0))
        .child(text("Keeps the newest 50 Runs that acted").font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).nowrap());
    column.child(footer)
}

pub fn view(s: &State, look: Look, routine: &Routine, runs: &[Run], unread: &HashSet<String>) -> El {
    list(s, look, routine, runs, unread, false)
}
