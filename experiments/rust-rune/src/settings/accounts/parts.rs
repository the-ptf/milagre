//! The pieces the Accounts list and detail share (`accounts/account-parts.tsx`): the status line, the provider tile,
//! the Default chip, the detail header and its rows, and a terminal command.

use rune::{El, col, el, row, text};

use super::list::Tone;
use crate::settings::styles::Styled;
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CONTROL, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_10, TEXT_11, TEXT_12, TEXT_17, weight};
use crate::ui::dot;
use crate::workspace::chat::composer::catalog::logo;

/// The `StatusLine`'s dot colour.
fn tone_color(look: Look, tone: Tone) -> rune::Color {
    let t = look.t;
    match tone {
        Tone::Ready => t.green,
        Tone::Cli => t.accent,
        Tone::Warning => t.orange,
        Tone::Error => t.red,
        Tone::Muted => t.ink4,
    }
}

/// `StatusLine`: a 6 px dot and a 12 px label.
pub fn status_line(look: Look, tone: Tone, label: &str) -> El {
    row()
        .gap(6.0)
        .center_y()
        .min_w(0.0)
        .child(dot(tone_color(look, tone), 6.0).a11y_hidden())
        .child(text(label.to_string()).hint12(look).min_w(0.0).truncate())
}

/// `ProviderTile`: the provider's logo in a bordered tile, 32 or 40 square.
pub fn provider_tile(look: Look, provider: &str, size: f32) -> El {
    let t = look.t;
    let (radius, mark) = if size >= 40.0 { (RADIUS_CARD, 22.0) } else { (RADIUS_CONTROL, 18.0) };
    el().size(size, size).radius(radius).border(1.0, t.line).fill(t.surface).center().a11y_hidden().child(logo(provider, mark, t.ink))
}

/// `DefaultChip`.
pub fn default_chip(look: Look) -> El {
    let t = look.t;
    row().px(4.0).radius(RADIUS_INLINE).fill(t.green_tint).child(text("Default").font(look.ui(weight(TEXT_10, MEDIUM))).color(t.green_ink))
}

/// `DetailHeader`: the tile, a 17 px title and the status under it, over a line.
pub fn detail_header(look: Look, icon: El, title: El, status: El) -> El {
    row()
        .px(24.0)
        .py(20.0)
        .gap(12.0)
        .center_y()
        .border_sides([0.0, 0.0, 1.0, 0.0], look.t.line)
        .child(icon)
        .child(col().min_w(0.0).gap(2.0).child(title).child(status))
}

/// A header title: `text-17 font-semibold`.
pub fn header_title(look: Look, words: &str) -> El {
    text(words.to_string()).font(look.ui(weight(TEXT_17, SEMIBOLD))).color(look.t.ink).role("heading").level(2).truncate().min_w(0.0)
}

/// The detail's 12 px muted subtitle.
pub fn header_note(look: Look, words: &str) -> El {
    text(words.to_string()).font(look.ui(weight(TEXT_12, REGULAR))).color(look.t.ink3)
}

/// `DetailRow`: a label and its description, with `control` on the right, or under them when `stacked`. Lines
/// between rows are [`detail`]'s.
pub fn detail_row(look: Look, key: &str, label: &str, description: Option<String>, control: Option<El>, stacked: bool) -> El {
    let words = col()
        .min_w(0.0)
        .gap(2.0)
        .child(text(label.to_string()).medium13(look).wrap())
        .children(description.map(|description| text(description).hint12(look).w_full().wrap()));
    let mut r = if stacked { col().gap(12.0) } else { row().gap(24.0).justify_between() };
    r = r.key(key).role("group").label(label).w_full().px(24.0).py(16.0).child(if stacked { words } else { words.grow(1.0) });
    match control {
        Some(control) if stacked => r.child(control.w_full().min_w(0.0)),
        Some(control) => r.child(control.max_w(300.0).shrink()),
        None => r,
    }
}

/// A detail: its header, then `rows` divided by lines.
pub fn detail(look: Look, key: &str, label: &str, header: El, rows: Vec<El>) -> El {
    let last = rows.len().saturating_sub(1);
    let line = look.t.line;
    col().key(key).role("group").label(label).min_w(0.0).child(header).children(
        rows.into_iter().enumerate().map(move |(i, row)| if i < last { row.border_sides([0.0, 0.0, 1.0, 0.0], line) } else { row }),
    )
}

/// `TerminalCommand`: a lead-in and the command in a code chip.
pub fn terminal_command(look: Look, command: &str, lead: &str) -> El {
    let t = look.t;
    row()
        .gap(8.0)
        .center_y()
        .flex_wrap()
        .child(text(lead.to_string()).hint12(look))
        .child(row().px(6.0).py(2.0).radius(RADIUS_INLINE).fill(t.inset).child(mono(look, command)))
}

/// A 12 px code line in the monospace font.
pub fn mono(look: Look, words: &str) -> El {
    text(words.to_string())
        .font(look.ui(weight(TEXT_12, REGULAR)).family(look.ap.mono_font.map_or(rune::Family::SystemMono, rune::Family::Named)))
        .color(look.t.ink)
        .min_w(0.0)
}

/// An 11 px note.
pub fn small(look: Look, words: &str) -> El {
    text(words.to_string()).font(look.ui(weight(TEXT_11, REGULAR))).color(look.t.ink3).w_full().wrap()
}
