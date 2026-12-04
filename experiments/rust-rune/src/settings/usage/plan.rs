//! The Plan usage tab (`usage/AccountUsageSection.tsx`): each provider's accounts with their limit windows, the
//! display select and refresh in the toolbar, and Set as default on this computer.

use rune::{El, Tx, col, el, row, text};
use serde_json::Value;

use crate::app::State;
use crate::data::LOCAL;
use crate::icons::{self, IconSize};
use crate::logic::usage::report::{
    UsageDisplay, UsageTone, format_percent, format_resets_at, format_updated_ago, shown_percent, shown_suffix, usage_tone,
};
use crate::logic::usage::time::{SystemZone, format_iso, parse_iso_ms};
use crate::settings::rows::select_w;
use crate::theme::Look;
use crate::theme::elevation::{shadow_card, with_shadows};
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_11, TEXT_12, TEXT_13, TEXT_15, weight};
use crate::ui::overlay::Layer;
use crate::workspace::chat::composer::catalog::{logo, provider_name};

/// Picker order (`PROVIDER_ORDER`).
const ORDER: [&str; 4] = ["codex", "claude", "antigravity", "kiro"];
pub const EMPTY: &str = "No connected accounts. Sign in to a provider in Accounts to see its plan usage.";
pub const REFRESH_FAILED: &str = "Couldn't refresh account usage. Try again.";

/// One `UsageWindow`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Window {
    pub id: String,
    pub label: String,
    pub used_percent: f64,
    pub resets_at: Option<String>,
    pub detail: Option<String>,
}

/// One `ProviderUsage` with its account.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Entry {
    pub provider: String,
    pub id: String,
    pub label: String,
    pub email: Option<String>,
    pub default: bool,
    pub ready: bool,
    pub status: String,
    pub windows: Vec<Window>,
    pub updated_at: String,
    pub message: Option<String>,
    pub banked_resets: u32,
}

fn text_of(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_owned)
}

/// Reads a `UsageSnapshot`'s providers.
pub fn read(value: &Value) -> Vec<Entry> {
    let Some(list) = value["providers"].as_array() else { return Vec::new() };
    list.iter()
        .map(|item| {
            let account = &item["account"];
            Entry {
                provider: text_of(item, "provider").unwrap_or_default(),
                id: text_of(account, "id").unwrap_or_default(),
                label: text_of(account, "label").unwrap_or_default(),
                email: text_of(account, "email"),
                default: account["default"] == true,
                ready: account.get("state").is_none_or(|state| state == "ready"),
                status: text_of(item, "status").unwrap_or_default(),
                windows: item["windows"]
                    .as_array()
                    .map(|windows| {
                        windows
                            .iter()
                            .map(|w| Window {
                                id: text_of(w, "id").unwrap_or_default(),
                                label: text_of(w, "label").unwrap_or_default(),
                                used_percent: w["usedPercent"].as_f64().unwrap_or(0.0),
                                resets_at: text_of(w, "resetsAt"),
                                detail: text_of(w, "detail"),
                            })
                            .collect()
                    })
                    .unwrap_or_default(),
                updated_at: text_of(item, "updatedAt").unwrap_or_default(),
                message: text_of(item, "message"),
                banked_resets: item["bankedResets"].as_u64().unwrap_or(0) as u32,
            }
        })
        .collect()
}

/// `mergeSnapshot` for a failed read: entries that had windows turn to errors and keep them.
pub fn keep_last_known(entries: &mut [Entry]) {
    for entry in entries.iter_mut().filter(|entry| !entry.windows.is_empty()) {
        entry.status = "error".into();
    }
}

/// `overviewUpdatedAt`: the oldest last good read.
fn updated_at(entries: &[Entry]) -> Option<String> {
    entries.iter().filter(|e| !e.windows.is_empty()).filter_map(|e| parse_iso_ms(&e.updated_at)).min().map(format_iso)
}

fn display(s: &State) -> UsageDisplay {
    if s.settings.store.usage_display == "remaining" { UsageDisplay::Remaining } else { UsageDisplay::Used }
}

/// The toolbar's controls: the display select and Refresh.
pub fn controls(s: &State, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let selected = usize::from(s.settings.store.usage_display == "remaining");
    let pick =
        select_w(look, s, "settings/usage/display", "Plan usage display", &["Used", "Remaining"], selected, 128.0, layer, |s, i, _| {
            s.settings_change(|store| store.usage_display = if i == 1 { "remaining".into() } else { "used".into() });
        });
    let loading = s.settings.pages.usage.plan_loading;
    let mut refresh = row()
        .key("settings/usage/refresh")
        .role("button")
        .label("Refresh plan usage")
        .size(32.0, 32.0)
        .center()
        .radius(RADIUS_CONTROL)
        .no_window_drag()
        .child(icons::glyph(&icons::REFRESH, IconSize::S16, t.ink3));
    refresh = if loading {
        refresh.disabled(true).opacity(0.4)
    } else {
        refresh.focusable(true).hover(t.hover).on_press(|s: &mut State| s.usage_read_plan(true))
    };
    row().gap(8.0).center_y().child(pick).child(refresh)
}

fn bar(look: Look, used: f64, display: UsageDisplay, tone: Option<UsageTone>) -> El {
    let t = look.t;
    let fill = match tone {
        Some(UsageTone::Warning) => t.orange,
        Some(UsageTone::Critical) => t.red,
        _ => t.ink3,
    };
    let shown = (shown_percent(used, display) / 100.0).clamp(0.0, 1.0) as f32;
    let mut track = row().h(4.0).w_full().radius(2.0).fill(t.line_strong).a11y_hidden();
    if shown > 0.0 {
        track = track.child(el().h_full().grow(shown).radius(2.0).fill(fill));
    }
    if shown < 1.0 {
        track = track.child(el().h_full().grow(1.0 - shown));
    }
    track
}

fn window_view(look: Look, window: &Window, display: UsageDisplay, stale: bool, now: i64) -> El {
    let t = look.t;
    let tone = usage_tone(window.used_percent);
    let ink = match tone {
        UsageTone::Warning => t.orange_ink,
        UsageTone::Critical => t.red_ink,
        _ => t.ink,
    };
    let resets = format_resets_at(window.resets_at.as_deref(), now, &SystemZone);
    let foot = [window.detail.clone(), resets].into_iter().flatten().collect::<Vec<_>>().join(" · ");
    col()
        .key(format!("settings/usage/window/{}", window.id))
        .grow(1.0)
        .min_w(200.0)
        .gap(8.0)
        .child(
            row().justify_between().gap(8.0).child(text(window.label.clone()).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3)).child(
                text(format!("{} {}", format_percent(shown_percent(window.used_percent, display)), shown_suffix(display)))
                    .font(look.ui(weight(TEXT_13, SEMIBOLD)))
                    .color(ink),
            ),
        )
        .child(bar(look, window.used_percent, display, if stale { None } else { Some(tone) }))
        .child(text(foot).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3))
}

fn account_view(s: &State, look: Look, entry: &Entry, now: i64) -> El {
    let t = look.t;
    let display = display(s);
    let page = &s.settings.pages.usage;
    let stale = entry.status == "error" && !entry.windows.is_empty();
    let name = provider_name(&entry.provider);
    let action = (page.computer == LOCAL && entry.ready && !entry.default).then(|| {
        let (p, a) = (entry.provider.clone(), entry.id.clone());
        let label = format!("Set {} as the {name} default on this computer", entry.label);
        crate::ui::button::Button::new(format!("settings/usage/{}/{}/default", entry.provider, entry.id), "Set as default")
            .variant(crate::ui::button::Variant::Secondary)
            .size(crate::ui::button::Size::Sm)
            .on_press(move |s: &mut State, _: &mut Tx| s.usage_set_default(&p, &a))
            .build(look)
            .label(label)
            .help(format!("Computer default on {}. Project and Link choices stay.", s.usage_computer_name()))
            .group_opacity(0.0, 1.0)
    });
    let identity = col()
        .w(302.0)
        .gap(4.0)
        .child(
            row()
                .min_h(24.0)
                .gap(8.0)
                .center_y()
                .child(
                    row()
                        .grow(1.0)
                        .min_w(0.0)
                        .gap(8.0)
                        .center_y()
                        .child(text(entry.label.clone()).font(look.ui(weight(TEXT_13, SEMIBOLD))).color(t.ink).min_w(0.0).truncate())
                        .children(entry.default.then(|| {
                            text("Default")
                                .font(look.ui(weight(TEXT_11, REGULAR)))
                                .color(t.ink2)
                                .label(format!("Computer default for {name}"))
                        })),
                )
                .children(action),
        )
        .children(entry.email.as_ref().map(|email| text(email.clone()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3)))
        .children(stale.then(|| {
            text(format!("Last known · {}", format_updated_ago(&entry.updated_at, now)))
                .font(look.ui(weight(TEXT_11, REGULAR)))
                .color(t.ink3)
        }));
    let windows = (!entry.windows.is_empty()).then(|| {
        entry.windows.iter().fold(row().w_full().gap(32.0), |grid, window| grid.child(window_view(look, window, display, stale, now)))
    });
    let unavailable = entry.windows.is_empty().then(|| {
        row()
            .gap(8.0)
            .center_y()
            .child(icons::glyph(&icons::ALERT_CIRCLE, IconSize::S16, t.orange_ink))
            .child(text("Usage unavailable").font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2))
    });
    let error = entry.status == "error";
    let numbers =
        col()
            .grow(1.0)
            .min_w(0.0)
            .gap(8.0)
            .children(windows)
            .children((entry.banked_resets > 0).then(|| {
                text(format!("Banked resets: {} left", entry.banked_resets)).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2)
            }))
            .children(unavailable)
            .children(entry.message.as_ref().map(|message| {
                text(message.clone())
                    .font(look.ui(weight(TEXT_12, REGULAR)))
                    .color(if error { t.orange_ink } else { t.ink3 })
                    .role(if error { "alert" } else { "status" })
                    .wrap()
            }));
    row()
        .key(format!("settings/usage/{}/{}", entry.provider, entry.id))
        .hover_group()
        .w_full()
        .gap(32.0)
        .py(16.0)
        .child(identity)
        .child(numbers)
}

fn provider_card(s: &State, look: Look, provider: &str, entries: &[&Entry], now: i64) -> El {
    let t = look.t;
    let name = provider_name(provider);
    let count = format!("{} {}", entries.len(), if entries.len() == 1 { "account" } else { "accounts" });
    let mut list = col().w_full();
    for (i, entry) in entries.iter().enumerate() {
        let item = account_view(s, look, entry, now);
        list = list.child(if i > 0 { item.border_sides([1.0, 0.0, 0.0, 0.0], t.line) } else { item });
    }
    let error = s.settings.pages.usage.default_errors.get(provider);
    with_shadows(
        col()
            .key(format!("settings/usage/{provider}"))
            .w_full()
            .padding(16.0)
            .pb(0.0)
            .radius(RADIUS_CARD)
            .fill(t.surface)
            .child(
                row()
                    .gap(8.0)
                    .center_y()
                    .pb(12.0)
                    .role("heading")
                    .level(2)
                    .label(format!("{name}, {count}"))
                    .child(logo(provider, 16.0, t.ink))
                    .child(text(name).font(look.ui(weight(TEXT_15, SEMIBOLD))).color(t.ink))
                    .child(text(count).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink3)),
            )
            .children(
                error.map(|error| text(error.clone()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.orange_ink).role("alert").pt(8.0)),
            )
            .child(list.pb(0.0)),
        shadow_card(t),
    )
}

/// The tab.
pub fn view(s: &State, look: Look, now: i64) -> El {
    let t = look.t;
    let page = &s.settings.pages.usage;
    let mut section = col().key("settings/usage/plan").role("group").label("Plan usage").w_full().gap(16.0);
    let entries = page.plan.as_deref().unwrap_or_default();
    for provider in ORDER {
        let group: Vec<&Entry> = entries.iter().filter(|e| e.provider == provider).collect();
        if !group.is_empty() {
            section = section.child(provider_card(s, look, provider, &group, now));
        }
    }
    if entries.is_empty() && page.plan_error.is_none() {
        let words = if page.plan_loading || page.plan.is_none() { "Checking account usage…" } else { EMPTY };
        section = section.child(text(words).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink3).role("status"));
    }
    if let Some(error) = &page.plan_error {
        section = section.child(text(error.clone()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.orange_ink).role("alert"));
    }
    let updated = updated_at(entries);
    let manage = (page.computer == LOCAL).then(|| {
        row()
            .key("settings/usage/manage")
            .role("button")
            .label("Manage accounts")
            .focusable(true)
            .min_h(24.0)
            .px(8.0)
            .center_y()
            .radius(RADIUS_CONTROL)
            .hover(t.hover)
            .no_window_drag()
            .child(text("Manage accounts").font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3))
            .on_press(|s: &mut State| s.open_settings(Some(crate::settings::nav::Section::Accounts)))
    });
    if updated.is_some() || manage.is_some() {
        section = section.child(
            row()
                .w_full()
                .justify_between()
                .center_y()
                .child(
                    text(updated.map(|at| format_updated_ago(&at, now)).unwrap_or_default())
                        .font(look.ui(weight(TEXT_11, REGULAR)))
                        .color(t.ink3),
                )
                .children(manage),
        );
    }
    section
}
