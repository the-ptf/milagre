//! Settings › Notifications (`NotificationsSettings.tsx`, `NotificationScheduleSetting.tsx`): the alerts, quiet hours,
//! the chime and the Routines dot.

use rune::{El, col, row, text};

use super::rows::{check, group, note, page_title, select_w, setting, toggle_pill};
use super::store::Schedule;
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CONTROL;
use crate::theme::typography::TEXT_12;
use crate::ui::overlay::Layer;

/// `NOTIFICATION_CHIMES`.
pub const CHIMES: [(&str, &str); 8] = [
    ("system", "System default"),
    ("miracle", "Miracle"),
    ("faaah", "FAAAH"),
    ("bombastic-side-eye", "Bombastic side eye"),
    ("vine-boom", "Vine boom"),
    ("metal-pipe", "Metal pipe"),
    ("bruh", "Bruh"),
    ("emotional-damage", "Emotional damage"),
];

pub const DAYS: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MODES: [&str; 3] = ["Anytime", "Weekdays, 9 AM to 5 PM", "Custom hours"];

/// `NOTIFICATION_TIMES`: every half hour as `HH:MM`, with its 12-hour label.
pub fn half_hours() -> Vec<(String, String)> {
    (0..48)
        .map(|i| {
            let (hour, minute) = (i / 2, (i % 2) * 30);
            let (h12, half) = (if hour % 12 == 0 { 12 } else { hour % 12 }, if hour < 12 { "AM" } else { "PM" });
            (format!("{hour:02}:{minute:02}"), format!("{h12}:{minute:02} {half}"))
        })
        .collect()
}

/// This computer's IANA zone: `TZ`, else where /etc/localtime points, else UTC.
pub fn local_zone() -> String {
    if let Some(zone) = std::env::var("TZ").ok().filter(|zone| !zone.is_empty()) {
        return zone.trim_start_matches(':').to_string();
    }
    std::fs::read_link("/etc/localtime")
        .ok()
        .and_then(|link| link.to_str().and_then(|l| l.split_once("zoneinfo/")).map(|(_, zone)| zone.to_string()))
        .unwrap_or_else(|| "UTC".into())
}

/// `notificationTimeZones`: this computer's zone, UTC, then every zone, once each.
pub fn time_zones(local: &str) -> Vec<String> {
    let mut zones: Vec<String> = Vec::new();
    for zone in [local, "UTC"].into_iter().chain(include_str!("time-zones.txt").lines()) {
        if !zone.is_empty() && !zones.iter().any(|z| z == zone) {
            zones.push(zone.to_string());
        }
    }
    zones
}

fn schedule_mode(schedule: Option<&Schedule>) -> usize {
    match schedule {
        None => 0,
        Some(s) if s.is_work_hours() => 1,
        Some(_) => 2,
    }
}

fn hours(look: Look, s: &State, schedule: &Schedule, layer: &mut Layer) -> El {
    let t = look.t;
    let times = half_hours();
    let labels: Vec<&str> = times.iter().map(|(_, label)| label.as_str()).collect();
    let start = times.iter().position(|(v, _)| *v == schedule.start).unwrap_or(18);
    let ends: Vec<(String, String)> = times.iter().filter(|(v, _)| *v != schedule.start).cloned().collect();
    let end_labels: Vec<&str> = ends.iter().map(|(_, label)| label.as_str()).collect();
    let end = ends.iter().position(|(v, _)| *v == schedule.end).unwrap_or(0);
    let end_values: Vec<String> = ends.iter().map(|(v, _)| v.clone()).collect();
    let zones = time_zones(&local_zone());
    let zone_labels: Vec<String> = zones.iter().map(|z| z.replace('_', " ")).collect();
    let zone_refs: Vec<&str> = zone_labels.iter().map(String::as_str).collect();
    let zone = zones.iter().position(|z| *z == schedule.time_zone).unwrap_or(0);
    let days = DAYS.iter().enumerate().fold(
        row().key("settings/days").role("group").label("Notification days").gap(6.0).flex_wrap(),
        |r, (i, day)| {
            let index = i as u8;
            let on = schedule.days.contains(&index);
            let only = on && schedule.days.len() == 1;
            r.child(toggle_pill(look, format!("settings/day/{i}"), day, on, only, move |s: &mut State| {
                s.settings_change(|store| {
                    if let Some(schedule) = &mut store.schedule {
                        if schedule.days.contains(&index) {
                            schedule.days.retain(|d| *d != index);
                        } else {
                            schedule.days.push(index);
                            schedule.days.sort_unstable();
                        }
                    }
                });
            }))
        },
    );
    let start_select = select_w(look, s, "settings/schedule-start", "Notification start time", &labels, start, 130.0, layer, |s, i, _| {
        let times = half_hours();
        s.settings_change(|store| {
            if let Some(schedule) = &mut store.schedule {
                schedule.start = times[i].0.clone();
                if schedule.start == schedule.end {
                    schedule.end = times[(i + 1) % times.len()].0.clone();
                }
            }
        });
    });
    let end_select = select_w(look, s, "settings/schedule-end", "Notification end time", &end_labels, end, 130.0, layer, move |s, i, _| {
        let value = end_values[i].clone();
        s.settings_change(|store| {
            if let Some(schedule) = &mut store.schedule {
                schedule.end = value;
            }
        });
    });
    let zone_select =
        select_w(look, s, "settings/schedule-zone", "Notification timezone", &zone_refs, zone, 280.0, layer, move |s, i, _| {
            let value = zones[i].clone();
            s.settings_change(|store| {
                if let Some(schedule) = &mut store.schedule {
                    schedule.time_zone = value;
                }
            });
        });
    let overnight = if schedule.start > schedule.end { "Ends the next day. " } else { "" };
    col()
        .gap(16.0)
        .px(16.0)
        .pb(12.0)
        .w_full()
        .child(days)
        .child(
            row()
                .gap(12.0)
                .center_y()
                .child(start_select)
                .child(text("to").font(look.ui(TEXT_12)).color(t.ink3))
                .child(end_select)
                .child(zone_select.max_w(220.0).min_w(0.0)),
        )
        .child(note(look, &format!("{overnight}Applies to Chat alerts and sounds on this Mac. Quiet-hour alerts are not sent later.")))
}

pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    let store = &s.settings.store;
    let mode = schedule_mode(store.schedule.as_ref());
    let mode_select = select_w(look, s, "settings/schedule", "Notification schedule", &MODES, mode, 200.0, layer, |s, i, _| {
        s.settings_change(|store| {
            let zone = store.schedule.as_ref().map_or_else(local_zone, |s| s.time_zone.clone());
            store.schedule = match i {
                0 => None,
                1 => Some(Schedule::work_hours(&zone)),
                _ => Some(Schedule { days: (0..7).collect(), ..store.schedule.clone().unwrap_or_else(|| Schedule::work_hours(&zone)) }),
            };
        });
    });
    let schedule_row =
        setting(look, s, "Notification schedule", Some("Quiet outside these hours. Unread Chats stay in your inbox."), mode_select);
    let schedule_block = match &store.schedule {
        Some(schedule) => col().w_full().child(schedule_row).child(hours(look, s, schedule, layer)),
        None => schedule_row,
    };
    let chime = CHIMES.iter().position(|(id, _)| *id == store.chime).unwrap_or(0);
    let chimes: Vec<&str> = CHIMES.iter().map(|(_, label)| *label).collect();
    let chime_select = select_w(look, s, "settings/chime", "Notification chime", &chimes, chime, 200.0, layer, |s, i, _| {
        let id = CHIMES[i].0.to_string();
        s.settings.played = Some(id.clone());
        s.settings_change(|store| store.chime = id);
    });
    let play = (store.chime != "system").then(|| {
        row()
            .key("settings/chime-play")
            .role("button")
            .label("Play notification chime")
            .focusable(true)
            .size(28.0, 28.0)
            .center()
            .radius(RADIUS_CONTROL)
            .fill(look.t.hover)
            .no_window_drag()
            .child(icons::glyph(&icons::VOLUME_HIGH, IconSize::S14, look.t.ink2))
            .on_press(|s: &mut State| s.settings.played = Some(s.settings.store.chime.clone()))
    });
    col()
        .w_full()
        .child(page_title(look, "Notifications"))
        .child(group(
            look,
            s,
            Some("Alerts"),
            None,
            vec![
                check(
                    look,
                    s,
                    "Notify when finished",
                    Some("When a turn finishes or fails while you are outside the chat"),
                    store.notify_on_completion,
                    |s, on| s.settings_change(|store| store.notify_on_completion = on),
                ),
                check(
                    look,
                    s,
                    "Dock badge",
                    Some("Count chats with unread replies or waiting for your input"),
                    store.show_dock_badge,
                    |s, on| s.settings_change(|store| store.show_dock_badge = on),
                ),
                check(
                    look,
                    s,
                    "Notify when waiting",
                    Some("When a chat needs an approval or an answer and Milagre is in the background"),
                    store.notify_when_waiting,
                    |s, on| s.settings_change(|store| store.notify_when_waiting = on),
                ),
            ],
        ))
        .child(group(look, s, Some("Schedule"), None, vec![schedule_block]))
        .child(group(
            look,
            s,
            Some("Sound"),
            None,
            vec![setting(
                look,
                s,
                "Notification chime",
                Some("Plays when a Chat finishes or needs you. Picking one plays it."),
                row().gap(6.0).center_y().children(play).child(chime_select),
            )],
        ))
        .child(group(
            look,
            s,
            Some("Routines"),
            None,
            vec![check(
                look,
                s,
                "Unread Runs dot",
                Some("On the Routines button and each Routine's row, while a Run's Chat has a result you haven't opened"),
                store.routine_nudges,
                |s, on| s.settings_change(|store| store.routine_nudges = on),
            )],
        ))
}
