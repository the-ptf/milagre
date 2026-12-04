//! A provider CLI's update (`provider-update-view.ts`, `ProviderUpdateCard.tsx`): what the pill says, the card for
//! one update and the row in the card that lists several.

use rune::{El, Tx, col, el, row, text};

use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CONTROL;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_13, resize, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::workspace::chat::composer::catalog::{logo, provider_name};

/// The order the card lists agents in.
pub const ORDER: [&str; 7] = ["claude", "codex", "antigravity", "kiro", "grok", "opencode", "pi"];

/// `ProviderUpdateChannel`: where a CLI came from.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Channel {
    HomebrewCask,
    HomebrewFormula,
    Npm,
    Installer,
    Milagre,
    Other,
}

/// `channelLabel`.
pub fn channel_label(channel: Option<Channel>) -> Option<&'static str> {
    match channel? {
        Channel::HomebrewCask | Channel::HomebrewFormula => Some("Homebrew"),
        Channel::Npm => Some("npm"),
        Channel::Installer => Some("the official installer"),
        Channel::Milagre | Channel::Other => None,
    }
}

/// `ProviderUpdateProgress`: bytes while downloading, then the install.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Progress {
    Download { received: f64, total: f64 },
    Install,
}

/// `ProviderUpdateStatus`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    Available,
    Updating,
    Done,
    Failed,
}

/// `ProviderUpdateItem`.
#[derive(Clone, Debug, PartialEq)]
pub struct ProviderUpdate {
    pub provider: &'static str,
    pub installed: String,
    pub version: String,
    pub channel: Option<Channel>,
    pub command: Option<String>,
    pub progress: Option<Progress>,
    pub status: Status,
    pub error: Option<String>,
    /// The last lines the failed command printed.
    pub log: Option<String>,
}

impl ProviderUpdate {
    pub fn available(provider: &'static str, installed: &str, version: &str, channel: Option<Channel>) -> Self {
        Self {
            provider,
            installed: installed.into(),
            version: version.into(),
            channel,
            command: None,
            progress: None,
            status: Status::Available,
            error: None,
            log: None,
        }
    }
}

/// `downloadPercent`: whole percent of a download whose size is known.
pub fn download_percent(progress: Option<Progress>) -> Option<u32> {
    match progress? {
        Progress::Download { received, total } if total > 0.0 => Some(((received / total) * 100.0).floor().clamp(0.0, 100.0) as u32),
        _ => None,
    }
}

/// `progressLine`: "Downloading · 14.2 of 38.4 MB", or "Installing…".
pub fn progress_line(progress: Option<Progress>) -> String {
    match progress {
        Some(Progress::Download { received, total }) if total > 0.0 => {
            format!("Downloading · {:.1} of {:.1} MB", received / 1_000_000.0, total / 1_000_000.0)
        }
        _ => "Installing…".into(),
    }
}

/// `installedLine`: the version you have and how it was installed.
pub fn installed_line(item: &ProviderUpdate, computer: Option<&str>) -> String {
    let via = channel_label(item.channel).map(|via| format!(", installed with {via}")).unwrap_or_default();
    let on = computer.map(|computer| format!(" on {computer}")).unwrap_or_default();
    format!("You have {}{via}{on}.", item.installed)
}

/// `updateTitle`.
pub fn update_title(item: &ProviderUpdate) -> String {
    let name = provider_name(item.provider);
    match item.status {
        Status::Updating => format!("Updating {name}"),
        Status::Done => format!("{name} {} installed", item.version),
        Status::Failed => format!("{name} update failed"),
        Status::Available => format!("{name} {}", item.version),
    }
}

/// `UpdatePill`: what the collapsed pill says for a set of CLI updates.
#[derive(Clone, Debug, PartialEq)]
pub enum Pill {
    Updating { provider: &'static str, label: String, percent: Option<u32> },
    Failed { provider: &'static str, label: String },
    Done { label: String },
    Available { providers: Vec<&'static str>, label: String },
}

/// `updatePill`; `extra` counts other updates shown with them (Milagre's).
pub fn update_pill(items: &[ProviderUpdate], extra: usize) -> Option<Pill> {
    let first = items.first()?;
    if let Some(updating) = items.iter().find(|item| item.status == Status::Updating) {
        let percent = download_percent(updating.progress);
        let name = provider_name(updating.provider);
        let label = if percent.is_none() { format!("Installing {name}…") } else { format!("Updating {name}") };
        return Some(Pill::Updating { provider: updating.provider, label, percent });
    }
    if let Some(failed) = items.iter().find(|item| item.status == Status::Failed) {
        return Some(Pill::Failed { provider: failed.provider, label: format!("{} update failed", provider_name(failed.provider)) });
    }
    let pending: Vec<&ProviderUpdate> = items.iter().filter(|item| item.status != Status::Done).collect();
    if pending.is_empty() && extra == 0 {
        let label = if items.len() == 1 {
            format!("{} {} installed", provider_name(first.provider), first.version)
        } else {
            format!("{} updates installed", items.len())
        };
        return Some(Pill::Done { label });
    }
    if let [only] = pending.as_slice()
        && extra == 0
    {
        return Some(Pill::Available {
            providers: vec![only.provider],
            label: format!("{} {}", provider_name(only.provider), only.version),
        });
    }
    Some(Pill::Available {
        providers: pending.iter().map(|item| item.provider).collect(),
        label: format!("{} updates", pending.len() + extra),
    })
}

/// `UpdateMark`: the agent's logo, a green check once installed.
pub fn mark(look: Look, item: &ProviderUpdate, size: IconSize) -> El {
    if item.status == Status::Done {
        return icons::glyph(&icons::CHECKMARK_CIRCLE_02, size, look.t.green);
    }
    logo(item.provider, size.points(), look.t.ink)
}

/// `UpdateLogos`: the gift for Milagre's own update, then each agent's logo, overlapping.
pub fn logos(look: Look, providers: &[&'static str], app: bool, size: IconSize) -> El {
    let t = look.t;
    let side = size.points();
    let gift = app.then(|| icons::glyph(&icons::GIFT, size, t.ink));
    row().center_y().children(gift).children(providers.iter().enumerate().map(|(i, provider)| {
        let tucked = i > 0 || app;
        el().size(side + 4.0, side + 4.0)
            .ml(if tucked { -6.0 } else { -2.0 })
            .center()
            .radius(side)
            .fill(t.surface)
            .child(logo(provider, side, t.ink))
    }))
}

/// `ProgressBar`: a rounded track filled to `value` (0 to 1).
pub fn progress_bar(look: Look, key: &str, value: f32, label: &str) -> El {
    let t = look.t;
    let value = value.clamp(0.0, 1.0);
    row()
        .key(key.to_string())
        .role("progressbar")
        .label(label.to_string())
        .grow(1.0)
        .h(6.0)
        .radius(3.0)
        .fill(t.line)
        .clip_rounded(3.0)
        .child(el().h_full().w_frac(value).radius(3.0).fill(t.ink))
}

fn progress(look: Look, item: &ProviderUpdate) -> El {
    let t = look.t;
    let percent = download_percent(item.progress);
    let label = format!("{} update", provider_name(item.provider));
    col()
        .w_full()
        .child(
            row()
                .w_full()
                .gap(12.0)
                .center_y()
                .child(progress_bar(look, "update/cli/progress", percent.unwrap_or(0) as f32 / 100.0, &label))
                .children(
                    percent.map(|percent| text(format!("{percent}%")).font(look.ui(TEXT_12)).color(t.ink2).w(36.0).align(rune::Align::End)),
                ),
        )
        .child(text(progress_line(item.progress)).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).mt(8.0))
        .children(
            item.command
                .as_ref()
                .map(|command| text(format!("$ {command}")).font(resize(look.ap.code(), 11.0 - look.ap.code().size)).color(t.ink3).mt(6.0)),
        )
}

/// The red line that says what failed.
pub fn error_line(look: Look, error: &str) -> El {
    let t = look.t;
    row()
        .role("alert")
        .w_full()
        .gap(6.0)
        .child(icons::glyph(&icons::ALERT_CIRCLE, IconSize::S14, t.red_ink))
        .child(text(error.to_string()).font(look.ui(weight(TEXT_13, REGULAR))).color(t.red_ink).grow(1.0).min_w(0.0).wrap())
}

/// `ProviderUpdateBody`: what you have, then the download, then the result.
pub fn body(s: &State, look: Look, item: &ProviderUpdate) -> El {
    let t = look.t;
    let words = look.ui(weight(TEXT_13, REGULAR));
    let description = col().key("update/description").w_full().mt(12.0);
    let description = match item.status {
        Status::Available => description.child(text(installed_line(item, None)).font(words).color(t.ink2).w_full().wrap()),
        Status::Updating => description.child(progress(look, item)),
        Status::Done => description.child(text(format!("New Chats start on {}.", item.version)).font(words).color(t.ink2)),
        Status::Failed => {
            description.children(item.error.as_deref().map(|error| error_line(look, error))).children(item.log.as_ref().map(|log| {
                text(log.clone())
                    .font(resize(look.ap.code(), 11.0 - look.ap.code().size))
                    .color(t.ink2)
                    .w_full()
                    .wrap()
                    .mt(10.0)
                    .px(12.0)
                    .py(10.0)
                    .radius(RADIUS_CONTROL)
                    .fill(t.inset)
                    .border(1.0, t.line)
            }))
        }
    };
    let provider = item.provider;
    let acts = matches!(item.status, Status::Available | Status::Failed).then(|| {
        let copy = item.command.clone().filter(|_| item.status == Status::Failed).map(|command| {
            let copied = s.notices.copied;
            Button::new("update/cli/copy", if copied { "Copied" } else { "Copy command" })
                .variant(Variant::Secondary)
                .icon(if copied { &icons::TICK_02 } else { &icons::COPY_01 })
                .on_press(move |s: &mut State, tx: &mut Tx| {
                    crate::platform::clipboard::copy_rich_text(tx, &command, None);
                    s.notices.copied = true;
                })
                .build(look)
                .grow(1.0)
        });
        row().w_full().mt(20.0).gap(8.0).children(copy).child(
            Button::new("update/cli/install", if item.status == Status::Failed { "Try again" } else { "Update" })
                .on_press(move |s: &mut State, _: &mut Tx| s.provider_update_install(provider))
                .build(look)
                .grow(1.0),
        )
    });
    col().w_full().child(description).children(acts)
}

/// `ProviderUpdateRow`: one row of the card that lists several updates.
pub fn list_row(look: Look, item: &ProviderUpdate, locked: bool) -> El {
    let t = look.t;
    let provider = item.provider;
    let detail = match (&item.error, item.status) {
        (Some(error), Status::Failed) => text(error.clone()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.red_ink),
        _ => text(format!("{} → {}", item.installed, item.version)).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3),
    };
    let lines = col()
        .grow(1.0)
        .min_w(0.0)
        .child(
            text(format!("{} {}", provider_name(provider), item.version))
                .font(look.ui(weight(TEXT_13, MEDIUM)))
                .color(t.ink)
                .nowrap()
                .truncate(),
        )
        .child(detail.nowrap().truncate());
    let trailing = match item.status {
        Status::Available | Status::Failed => {
            Button::new(format!("update/list/{provider}"), if item.status == Status::Failed { "Retry" } else { "Update" })
                .variant(Variant::Secondary)
                .size(Size::Xs)
                .disabled(locked)
                .on_press(move |s: &mut State, _: &mut Tx| s.provider_update_install(provider))
                .build(look)
        }
        Status::Updating => row().gap(6.0).center_y().child(crate::ui::spinner_turning(t, 12.0)).child(
            text(download_percent(item.progress).map_or("Installing".into(), |percent| format!("{percent}%")))
                .font(look.ui(weight(TEXT_12, REGULAR)))
                .color(t.ink3),
        ),
        Status::Done => row()
            .gap(4.0)
            .center_y()
            .child(icons::glyph(&icons::TICK_02, IconSize::S14, t.green_ink))
            .child(text("Updated").font(look.ui(weight(TEXT_12, REGULAR))).color(t.green_ink)),
    };
    row()
        .key(format!("update/row/{provider}"))
        .w_full()
        .px(8.0)
        .py(8.0)
        .gap(10.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .hover(t.hover)
        .child(logo(provider, 18.0, t.ink))
        .child(lines)
        .child(trailing)
}

/// The small type the list's footnote uses.
pub fn footnote(look: Look, words: &str) -> El {
    text(words.to_string()).font(look.ui(weight(TEXT_12, REGULAR))).color(look.t.ink3).w_full().wrap()
}
