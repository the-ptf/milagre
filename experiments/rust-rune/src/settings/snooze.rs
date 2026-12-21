//! Settings › General › Snooze options (`SnoozeOptionsSetting.tsx`, `@milagre/shared/snooze`): the choices every
//! Chat's Snooze menu offers, kept per device under `snoozePresets`.

use rune::{El, Tx, row, text};
use serde_json::{Value, json};

use super::rows::{group_with, select_w};
use crate::app::State;
use crate::icons;
use crate::logic::usage::time::{DAY, FixedZone, MINUTE, SystemZone, Zone, civil_from_days, epoch_ms};
use crate::settings::styles::Styled;
use crate::theme::Look;
use crate::theme::typography::TEXT_12;
use crate::ui::button::{Button, IconButton, IconSide, Size, Variant};
use crate::ui::overlay::Layer;

/// `SNOOZE_DURATION_OPTIONS`, in minutes.
pub const DURATIONS: [u32; 10] = [15, 30, 60, 120, 180, 240, 480, 1440, 2880, 10080];
pub const DEFAULT_MINUTES: u32 = 60;
pub const PRESETS_MAX: usize = 8;
const WEEKDAYS: [&str; 7] = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
/// `SNOOZE_PRESET_DAYS`: what an "at" option's When can be; a weekday means the next one after today.
pub const DAYS: [&str; 9] = ["today", "tomorrow", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];

/// One Snooze option.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Preset {
    After(u32),
    At { day: String, time: String },
}

fn at(day: &str, time: &str) -> Preset {
    Preset::At { day: day.into(), time: time.into() }
}

/// `SNOOZE_PRESET_DEFAULTS`.
pub fn defaults() -> Vec<Preset> {
    vec![Preset::After(60), Preset::After(180), at("today", "18:00"), at("tomorrow", "09:00"), at("monday", "09:00")]
}

fn add_order() -> Vec<Preset> {
    let mut order = defaults();
    order.extend([Preset::After(30), at("saturday", "09:00"), Preset::After(1440)]);
    order
}

/// `normalizeSnoozeMinutes`.
pub fn normalize_minutes(minutes: u32) -> u32 {
    if DURATIONS.contains(&minutes) { minutes } else { DEFAULT_MINUTES }
}

/// `SNOOZE_TIMES`: every half hour.
pub fn times() -> Vec<String> {
    (0..48).map(|i| format!("{:02}:{}", i / 2, if i % 2 == 1 { "30" } else { "00" })).collect()
}

impl Preset {
    /// `snoozePresetId`.
    pub fn id(&self) -> String {
        match self {
            Preset::After(minutes) => format!("after:{minutes}"),
            Preset::At { day, time } => format!("at:{day}:{time}"),
        }
    }

    fn read(value: &Value) -> Option<Preset> {
        match value.get("kind")?.as_str()? {
            "after" => {
                let minutes = value.get("minutes")?.as_u64()? as u32;
                DURATIONS.contains(&minutes).then_some(Preset::After(minutes))
            }
            "at" => {
                let day = value.get("day")?.as_str()?;
                let time = value.get("time")?.as_str()?;
                (DAYS.contains(&day) && times().iter().any(|t| t == time)).then(|| at(day, time))
            }
            _ => None,
        }
    }

    pub fn write(&self) -> Value {
        match self {
            Preset::After(minutes) => json!({ "kind": "after", "minutes": minutes }),
            Preset::At { day, time } => json!({ "kind": "at", "day": day, "time": time }),
        }
    }

    /// `withSnoozePresetDay`: switching When keeps the time, or the duration, when the new kind has one.
    pub fn with_day(&self, day: &str) -> Preset {
        match (day, self) {
            ("after", Preset::After(_)) => self.clone(),
            ("after", _) => Preset::After(60),
            (_, Preset::At { time, .. }) => at(day, time),
            _ => at(day, "09:00"),
        }
    }
}

/// `normalizeSnoozePresets`: the defaults when missing, else the valid ones, at most eight.
pub fn read_presets(value: Option<&Value>) -> Vec<Preset> {
    match value.and_then(Value::as_array) {
        Some(list) => list.iter().filter_map(Preset::read).take(PRESETS_MAX).collect(),
        None => defaults(),
    }
}

/// `nextSnoozePreset`: the first of a fixed list not already there.
pub fn next_preset(presets: &[Preset]) -> Preset {
    add_order().into_iter().find(|p| !presets.iter().any(|q| q.id() == p.id())).unwrap_or(Preset::After(60))
}

/// `snoozeDurationLabel`.
pub fn duration_label(minutes: u32) -> String {
    match minutes {
        m if m < 60 => format!("{m} minutes"),
        10080 => "1 week".into(),
        1440 => "1 day".into(),
        m if m % 1440 == 0 => format!("{} days", m / 1440),
        60 => "1 hour".into(),
        m => format!("{} hours", m / 60),
    }
}

fn capital(word: &str) -> String {
    let mut chars = word.chars();
    chars.next().map(|c| c.to_uppercase().chain(chars).collect()).unwrap_or_default()
}

/// The When dropdown's label for `day` ("after" is In).
pub fn day_label(day: &str) -> String {
    match day {
        "after" => "In".into(),
        "today" => "Today".into(),
        "tomorrow" => "Tomorrow".into(),
        other => capital(other),
    }
}

/// `9:30` for `09:30`.
pub fn time_label(time: &str) -> String {
    format!("{}:{}", time[..2].parse::<u32>().unwrap_or(0), &time[3..])
}

/// A clock: now, and the local offset at a moment.
pub struct Clock<'a> {
    pub now: i64,
    pub zone: &'a dyn Zone,
}

impl Clock<'_> {
    fn local_days(&self, ms: i64) -> i64 {
        (ms + i64::from(self.zone.offset_minutes(ms)) * MINUTE).div_euclid(DAY)
    }

    fn wall(&self, days: i64, hour: i64, minute: i64) -> i64 {
        let (y, m, d) = civil_from_days(days);
        let guess = epoch_ms(y, m, d, hour, minute, self.zone.offset_minutes(self.now));
        epoch_ms(y, m, d, hour, minute, self.zone.offset_minutes(guess))
    }
}

/// A Snooze menu choice: its id, label and when it wakes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Choice {
    pub id: String,
    pub label: String,
    pub until: i64,
}

/// `snoozePresetChoice`: what an option offers now, or `None` once a time today has passed.
pub fn choice(preset: &Preset, clock: &Clock) -> Option<Choice> {
    match preset {
        Preset::After(minutes) => Some(Choice {
            id: preset.id(),
            label: format!("In {}", duration_label(*minutes)),
            until: clock.now + i64::from(*minutes) * MINUTE,
        }),
        Preset::At { day, time } => {
            let today = clock.local_days(clock.now);
            let weekday = (today + 4).rem_euclid(7);
            let days = match day.as_str() {
                "today" => 0,
                "tomorrow" => 1,
                other => {
                    let target = WEEKDAYS.iter().position(|d| *d == other).unwrap_or(0) as i64;
                    match (target - weekday + 7) % 7 {
                        0 => 7,
                        n => n,
                    }
                }
            };
            let hour: i64 = time[..2].parse().ok()?;
            let minute: i64 = time[3..].parse().ok()?;
            let until = clock.wall(today + days, hour, minute);
            if until <= clock.now {
                return None;
            }
            let label = match days {
                0 if hour < 12 => "This morning".into(),
                0 if hour < 17 => "This afternoon".into(),
                0 => "This evening".into(),
                1 => "Tomorrow".into(),
                _ if day == "monday" => "Next week".into(),
                7 => format!("Next {}", capital(day)),
                _ => capital(day),
            };
            Some(Choice { id: preset.id(), label, until })
        }
    }
}

/// `snoozeChoices`: each option's choice, soonest first, without passed times or two at the same minute.
pub fn choices(presets: &[Preset], clock: &Clock) -> Vec<Choice> {
    let mut all: Vec<Choice> = presets.iter().filter_map(|p| choice(p, clock)).collect();
    all.sort_by_key(|c| c.until);
    let mut minutes = Vec::new();
    all.retain(|c| {
        let minute = c.until.div_euclid(MINUTE);
        let fresh = !minutes.contains(&minute);
        minutes.push(minute);
        fresh
    });
    all
}

/// `snoozeTimeLabel`: `16:05` today, `Tue 9:00` on another day.
pub fn time_of(until: i64, clock: &Clock) -> String {
    let local = until + i64::from(clock.zone.offset_minutes(until)) * MINUTE;
    let minutes = local.rem_euclid(DAY) / MINUTE;
    let time = format!("{}:{:02}", minutes / 60, minutes % 60);
    let days = local.div_euclid(DAY);
    if days == clock.local_days(clock.now) {
        return time;
    }
    const SHORT: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    format!("{} {time}", SHORT[(days + 4).rem_euclid(7) as usize])
}

/// One option's line in Settings: what it puts in the menu now, or why it puts nothing.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Line {
    Shows { label: String, when: String },
    Note(&'static str),
}

/// `snoozePresetEditor`'s rows.
pub fn lines(presets: &[Preset], clock: &Clock) -> Vec<Line> {
    let mut minutes = Vec::new();
    presets
        .iter()
        .map(|preset| match choice(preset, clock) {
            None => Line::Note("Passed for today"),
            Some(c) if minutes.contains(&c.until.div_euclid(MINUTE)) => Line::Note("Same time as an option above"),
            Some(c) => {
                minutes.push(c.until.div_euclid(MINUTE));
                Line::Shows { when: time_of(c.until, clock), label: c.label }
            }
        })
        .collect()
}

/// The footer under the options.
pub fn footer(presets: &[Preset], clock: &Clock) -> String {
    let menu = choices(presets, clock);
    if menu.is_empty() {
        return "The Snooze menu is empty. The Snooze button still works.".into();
    }
    let labels: Vec<&str> = menu.iter().map(|c| c.label.as_str()).collect();
    format!("Menu now: {}. Weekdays mean the next one after today.", labels.join(" · "))
}

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

impl State {
    fn save_presets(&mut self, presets: Vec<Preset>) {
        self.settings_change(|store| store.snooze_presets = presets);
    }
}

fn edit(s: &mut State, index: usize, change: impl FnOnce(&Preset) -> Preset) {
    let mut presets = s.settings.store.snooze_presets.clone();
    if let Some(preset) = presets.get_mut(index) {
        *preset = change(preset);
    }
    s.save_presets(presets);
}

fn option_row(look: Look, s: &State, index: usize, preset: &Preset, line: &Line, times: &[String], layer: &mut Layer) -> El {
    let t = look.t;
    let days: Vec<String> = std::iter::once("after").chain(DAYS).map(day_label).collect();
    let day_refs: Vec<&str> = days.iter().map(String::as_str).collect();
    let day_index = match preset {
        Preset::After(_) => 0,
        Preset::At { day, .. } => DAYS.iter().position(|d| d == day).map_or(0, |i| i + 1),
    };
    let key = format!("settings/snooze-option/{index}");
    let when = select_w(look, s, &format!("{key}/when"), "When", &day_refs, day_index, 130.0, layer, move |s, i, _| {
        let day = if i == 0 { "after" } else { DAYS[i - 1] };
        edit(s, index, |p| p.with_day(day));
    });
    let mut r = row()
        .key(key.clone())
        .role("group")
        .label(format!("Snooze option {}", index + 1))
        .min_h(48.0)
        .w_full()
        .px(16.0)
        .py(8.0)
        .gap(8.0)
        .center_y()
        .child(when);
    r = match preset {
        Preset::After(minutes) => {
            let labels: Vec<String> = DURATIONS.iter().map(|m| duration_label(*m)).collect();
            let refs: Vec<&str> = labels.iter().map(String::as_str).collect();
            let at = DURATIONS.iter().position(|m| m == minutes).unwrap_or(2);
            r.child(select_w(look, s, &format!("{key}/duration"), "Duration", &refs, at, 130.0, layer, move |s, i, _| {
                edit(s, index, |_| Preset::After(DURATIONS[i]));
            }))
        }
        Preset::At { time, .. } => {
            let labels: Vec<String> = times.iter().map(|t| time_label(t)).collect();
            let refs: Vec<&str> = labels.iter().map(String::as_str).collect();
            let at = times.iter().position(|t| t == time).unwrap_or(18);
            let all = times.to_vec();
            r.child(text("at").meta12(look)).child(select_w(
                look,
                s,
                &format!("{key}/time"),
                "Time",
                &refs,
                at,
                100.0,
                layer,
                move |s, i, _| {
                    let time = all[i].clone();
                    edit(s, index, |p| match p {
                        Preset::At { day, .. } => Preset::At { day: day.clone(), time },
                        other => other.clone(),
                    });
                },
            ))
        }
    };
    let summary = match line {
        Line::Shows { label, when } => row()
            .gap(8.0)
            .child(text(label.clone()).font(look.ui(TEXT_12)).color(t.ink2).nowrap())
            .child(text(when.clone()).meta12(look).nowrap()),
        Line::Note(note) => row().child(text(*note).meta12(look).truncate()),
    };
    r.child(row().grow(1.0).min_w(0.0).justify_end().child(summary)).child(
        IconButton::new(format!("{key}/remove"), &icons::CANCEL_01, format!("Remove snooze option {}", index + 1))
            .size(IconSide::S24)
            .on_press(move |s: &mut State, _: &mut Tx| {
                let mut presets = s.settings.store.snooze_presets.clone();
                presets.remove(index);
                s.save_presets(presets);
            })
            .build(look),
    )
}

/// Runs `f` with the clock the Snooze options read: the settings clock and zone when a test or scene sets them.
pub fn with_clock<R>(s: &State, f: impl FnOnce(&Clock) -> R) -> R {
    with_clock_at(s, s.settings.clock.unwrap_or_else(now_ms), f)
}

/// [`with_clock`] at `now`, for the sidebar, whose clock is the window's.
pub fn with_clock_at<R>(s: &State, now: i64, f: impl FnOnce(&Clock) -> R) -> R {
    let system = SystemZone;
    let fixed;
    let zone: &dyn Zone = match s.settings.zone {
        Some(offset) => {
            fixed = FixedZone(offset);
            &fixed
        }
        None => &system,
    };
    f(&Clock { now, zone })
}

/// The Snooze menu's choices now, each with when it wakes (`snoozeChoices`, `snoozeTimeLabel`).
pub fn menu_choices(s: &State, now: i64) -> Vec<(Choice, String)> {
    with_clock_at(s, now, |clock| {
        choices(&s.settings.store.snooze_presets, clock)
            .into_iter()
            .map(|c| {
                let when = time_of(c.until, clock);
                (c, when)
            })
            .collect()
    })
}

/// The Snooze options group.
pub fn group(look: Look, s: &State, layer: &mut Layer) -> El {
    let presets = &s.settings.store.snooze_presets;
    let lines = with_clock(s, |clock| lines(presets, clock));
    let all_times = times();
    let mut rows: Vec<El> =
        presets.iter().zip(&lines).enumerate().map(|(i, (preset, line))| option_row(look, s, i, preset, line, &all_times, layer)).collect();
    rows.push(
        row().px(8.0).py(6.0).child(
            Button::new("settings/snooze-option/add", "Add option")
                .variant(Variant::Quiet)
                .size(Size::Sm)
                .icon(&icons::PLUS_SIGN)
                .disabled(presets.len() >= PRESETS_MAX)
                .on_press(|s: &mut State, _: &mut Tx| {
                    let mut presets = s.settings.store.snooze_presets.clone();
                    presets.push(next_preset(&presets));
                    s.save_presets(presets);
                })
                .build(look),
        ),
    );
    let reset = (presets.iter().map(Preset::id).ne(defaults().iter().map(Preset::id))).then(|| {
        Button::new("settings/snooze-options/reset", "Reset")
            .variant(Variant::Link)
            .size(Size::Xs)
            .on_press(|s: &mut State, _: &mut Tx| s.save_presets(defaults()))
            .build(look)
    });
    let footer = with_clock(s, |clock| footer(presets, clock));
    group_with(look, s, Some("Snooze options"), reset, Some(&footer), rows)
}
