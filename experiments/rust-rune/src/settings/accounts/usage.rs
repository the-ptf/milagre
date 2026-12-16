//! An account's plan usage (`accounts/AccountUsage.tsx`): its limit windows with a bar each.

use rune::{El, col, row, text};

use super::State;
use super::parts::detail_row;
use crate::logic::usage::report::{UsageDisplay, UsageTone, format_percent, format_resets_at, shown_percent, shown_suffix, usage_tone};
use crate::logic::usage::time::SystemZone;
use crate::settings::styles::Styled;
use crate::settings::usage::plan::{Entry, bar};
use crate::theme::Look;
use crate::theme::typography::{SEMIBOLD, TEXT_12, weight};

fn display(s: &State) -> UsageDisplay {
    if s.settings.store.usage_display == "remaining" { UsageDisplay::Remaining } else { UsageDisplay::Used }
}

fn windows(look: Look, entry: &Entry, display: UsageDisplay, stale: bool, now: i64) -> El {
    let t = look.t;
    let mut grid = row().w_full().flex_wrap().gap(12.0);
    for window in &entry.windows {
        let tone = usage_tone(window.used_percent);
        let ink = match tone {
            UsageTone::Warning => t.orange_ink,
            UsageTone::Critical => t.red_ink,
            _ => t.ink,
        };
        let resets = format_resets_at(window.resets_at.as_deref(), now, &SystemZone);
        let label =
            [Some(window.label.clone()).filter(|label| !label.is_empty()), resets].into_iter().flatten().collect::<Vec<_>>().join(" · ");
        let percent = format!("{} {}", format_percent(shown_percent(window.used_percent, display)), shown_suffix(display));
        grid = grid.child(
            col()
                .key(format!("settings/accounts/usage/window/{}", window.id))
                .grow(1.0)
                .min_w(180.0)
                .gap(6.0)
                .child(
                    row()
                        .justify_between()
                        .gap(8.0)
                        .child(text(label).hint12(look).min_w(0.0).truncate())
                        .child(text(percent).font(look.ui(weight(TEXT_12, SEMIBOLD))).color(ink)),
                )
                .child(bar(look, window.used_percent, display, if stale { None } else { Some(tone) })),
        );
    }
    grid
}

/// The "Plan usage" row.
pub fn section(s: &State, look: Look, provider: &str, id: &str, plan: &str) -> El {
    let page = &s.settings.pages.accounts;
    let entry = page.usage.as_ref().and_then(|entries| entries.iter().find(|entry| entry.provider == provider && entry.id == id));
    let stale = entry.is_some_and(|entry| entry.status == "error" && !entry.windows.is_empty());
    let note = |words: String| text(words).hint12(look).w_full().wrap();
    let mut body = col().gap(8.0).w_full();
    match entry {
        None => {
            body = body.child(note(if page.usage.is_some() { "No usage reported for this account yet." } else { "Checking usage…" }.into()))
        }
        Some(entry) if entry.windows.is_empty() => {
            body = body.child(note(entry.message.clone().unwrap_or_else(|| "Usage unavailable.".into())));
        }
        Some(entry) => body = body.child(windows(look, entry, display(s), stale, crate::settings::usage::now())),
    }
    if let Some(entry) = entry.filter(|entry| entry.banked_resets > 0) {
        body = body.child(text(format!("Banked resets: {} left", entry.banked_resets)).body12(look));
    }
    detail_row(
        look,
        &format!("settings/accounts/{provider}/{id}/usage"),
        "Plan usage",
        (!plan.is_empty()).then(|| format!("{plan} plan")),
        Some(body),
        true,
    )
}
