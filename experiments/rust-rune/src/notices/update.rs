//! `UpdateNotice`: a pill above the composer that opens into a 360-point card, for Milagre's own update, one CLI's
//! or several. With no composer on screen it sits at the window's bottom left. The notice over the composer and
//! the release notes dialog live here too.

use rune::{Align, El, Side, Transition, Tx, col, el, row, text};

use super::provider::{self, Pill, Status, footnote, list_row, logos, progress_bar, update_pill, update_title};
use super::{Mode, Notices};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::platform::updates::{AppUpdate, UpdateStatus};
use crate::theme::Look;
use crate::theme::elevation::{shadow_btn, shadow_overlay, with_shadows};
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_12, TEXT_13, TEXT_15, weight};
use crate::ui::button::{Button, IconButton, Size, Variant};
use crate::ui::dot;
use crate::ui::motion::{SWAP, spring};
use crate::ui::overlay::Layer;
use crate::ui::overlay::dialog::{DialogSpec, dialog};

const AUTO_UPDATE_WAITING: &str =
    "Auto update is on: Milagre restarts by itself once no Chat or Routine is running and the Mac sits unused.";
const CARD_WIDTH: f32 = 360.0;
const CARD_RADIUS: f32 = 14.0;
pub(super) const NOTICE_KEY: &str = "notices/notice";

fn app_title(update: &AppUpdate) -> &'static str {
    match update.status {
        UpdateStatus::Installing => "Restarting Milagre",
        UpdateStatus::Downloaded => "Update available",
        UpdateStatus::Downloading => "Downloading update",
        UpdateStatus::Error => "Update failed",
        UpdateStatus::Checking => "Checking for updates",
        _ => "Up to date",
    }
}

fn app_description(update: &AppUpdate) -> String {
    let version = update.version.as_deref().filter(|version| !version.is_empty());
    match update.status {
        UpdateStatus::Downloaded => {
            format!("{} is ready to install.", version.map_or("The update".into(), |version| format!("v{version}")))
        }
        UpdateStatus::Installing => "Saving your work and restarting with the new version.".into(),
        UpdateStatus::Downloading => "You can keep working while Milagre downloads the update.".into(),
        UpdateStatus::UpToDate => "You have the latest version of Milagre.".into(),
        UpdateStatus::Checking => "Looking for a newer version of Milagre.".into(),
        _ => "The update could not finish.".into(),
    }
}

/// `noticeTitle`.
pub fn title(notices: &Notices, update: &AppUpdate) -> String {
    if notices.mode(update) == Mode::App {
        return app_title(update).into();
    }
    if let Some(single) = notices.single(update) {
        return update_title(single);
    }
    let pending = notices.providers.iter().filter(|item| item.status != Status::Done).count() + usize::from(notices.app_shown(update));
    if pending == 0 { "Everything is up to date".into() } else { format!("{pending} update{}", if pending == 1 { "" } else { "s" }) }
}

fn words(look: Look, line: String) -> El {
    text(line).font(look.ui(weight(TEXT_13, REGULAR))).color(look.t.ink2).w_full().wrap()
}

fn app_body(s: &State, look: Look, update: &AppUpdate) -> El {
    let t = look.t;
    let ready = update.ready();
    let installing = update.installing();
    let percent = update.percent();
    let description =
        col().key("update/description").role("status").w_full().mt(12.0).gap(8.0).child(words(look, app_description(update))).children(
            ready.then(|| {
                words(look, if update.auto { AUTO_UPDATE_WAITING.into() } else { "Restarting Milagre will stop running agents.".into() })
            }),
        );
    let download = update.downloading().then(|| {
        row()
            .w_full()
            .mt(16.0)
            .gap(12.0)
            .center_y()
            .child(progress_bar(look, "update/progress", percent as f32 / 100.0, "Update download"))
            .child(text(format!("{percent}%")).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2))
    });
    let error = s.notices.request_error.as_deref().or(update.error.as_deref()).map(|error| provider::error_line(look, error).mt(12.0));
    let notes = update.version.as_ref().filter(|version| !version.is_empty()).map(|_| {
        Button::new("update/notes", "What's new")
            .variant(Variant::Secondary)
            .on_press(|s: &mut State, _: &mut Tx| s.update_notes(true))
            .build(look)
            .grow(1.0)
    });
    let act = (ready || update.failed() || installing).then(|| {
        let label = if installing {
            "Restarting…"
        } else if ready {
            "Install & restart"
        } else {
            "Try again"
        };
        Button::new("update/act", label).disabled(installing).on_press(|s: &mut State, _: &mut Tx| s.update_act()).build(look).grow(1.0)
    });
    col()
        .w_full()
        .child(description)
        .children(download)
        .children(error)
        .child(row().w_full().mt(20.0).gap(8.0).children(notes).children(act))
}

fn app_row(look: Look, update: &AppUpdate, cli_left: bool) -> El {
    let t = look.t;
    let detail = match update.status {
        UpdateStatus::Downloading => format!("Downloading · {}%", update.percent()),
        UpdateStatus::Error => update.error.clone().unwrap_or_else(|| "The update could not finish.".into()),
        UpdateStatus::Installing => "Restarting…".into(),
        _ => "Restarts Milagre".into(),
    };
    let trailing = match update.status {
        UpdateStatus::Downloaded => Some(
            Button::new("update/row/app", "Restart")
                .variant(Variant::Secondary)
                .size(Size::Xs)
                .disabled(cli_left)
                .on_press(|s: &mut State, _: &mut Tx| s.update_act())
                .build(look),
        ),
        UpdateStatus::Installing => Some(crate::ui::spinner(t, 12.0)),
        _ => None,
    };
    row()
        .key("update/row/milagre")
        .w_full()
        .px(8.0)
        .py(8.0)
        .gap(10.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .hover(t.hover)
        .child(icons::glyph(&icons::GIFT, IconSize::S18, t.ink2))
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .child(
                    text(format!("Milagre {}", update.version.as_deref().unwrap_or_default()))
                        .font(look.ui(weight(TEXT_13, MEDIUM)))
                        .color(t.ink)
                        .nowrap()
                        .truncate(),
                )
                .child(
                    text(detail)
                        .font(look.ui(weight(TEXT_12, REGULAR)))
                        .color(if update.failed() { t.red_ink } else { t.ink3 })
                        .nowrap()
                        .truncate(),
                ),
        )
        .children(trailing)
}

fn list(s: &State, look: Look, update: &AppUpdate) -> El {
    let items = &s.notices.providers;
    let app = s.notices.app_shown(update);
    let updating = s.notices.cli_busy();
    let left = items.iter().filter(|item| matches!(item.status, Status::Available | Status::Failed)).count();
    let cli_first = updating || items.iter().any(|item| item.status == Status::Available);
    let ready = app && update.ready();
    let rows = col()
        .key("update/list")
        .role("list")
        .w_full()
        .mt(12.0)
        .ml(-8.0)
        .gap(2.0)
        .children(app.then(|| app_row(look, update, cli_first)))
        .children(items.iter().map(|item| list_row(look, item, updating)));
    let note = (ready && cli_first)
        .then(|| footnote(look, "Milagre restarts last, after the CLIs finish. Restarting stops running agents.").mt(10.0));
    let button = if left > 0 {
        let label = if left == items.len() { "Update all".into() } else { format!("Update {left} more") };
        Some(Button::new("update/all", label).disabled(updating).on_press(|s: &mut State, _: &mut Tx| s.provider_update_all()).build(look))
    } else {
        (ready && !updating)
            .then(|| Button::new("update/act", "Install & restart").on_press(|s: &mut State, _: &mut Tx| s.update_act()).build(look))
    };
    col().w_full().child(rows).children(note).children(button.map(|button| row().w_full().mt(16.0).child(button.grow(1.0))))
}

fn card(s: &State, look: Look, update: &AppUpdate) -> El {
    let t = look.t;
    let notices = &s.notices;
    let mode = notices.mode(update);
    let single = notices.single(update);
    let heading = title(notices, update);
    let mark = match single {
        Some(item) => provider::mark(look, item, IconSize::S18),
        None => icons::glyph(if mode == Mode::App { &icons::GIFT } else { &icons::DOWNLOAD_04 }, IconSize::S18, t.ink2),
    };
    let dismiss = (!update.installing() && !notices.cli_busy()).then(|| {
        IconButton::new("update/dismiss", &icons::CANCEL_01, "Dismiss update")
            .on_press(|s: &mut State, _: &mut Tx| s.update_dismiss())
            .build(look)
            .mr(-4.0)
    });
    let header = row()
        .w_full()
        .gap(12.0)
        .center_y()
        .child(mark)
        .child(text(heading.clone()).role("heading").font(look.ui(weight(TEXT_15, SEMIBOLD))).color(t.ink).grow(1.0).min_w(0.0))
        .children(dismiss);
    let body = match (mode, single) {
        (Mode::Cli, Some(item)) => provider::body(s, look, item),
        (Mode::List, _) => list(s, look, update),
        _ => app_body(s, look, update),
    };
    col()
        .key("update/card")
        .role("dialog")
        .label(heading)
        .w(CARD_WIDTH.min(s.window()[0] - 32.0))
        .padding(20.0)
        .child(header)
        .child(body)
        .on_escape(|s: &mut State, _: &mut Tx| s.update_close())
        .transition(Transition::opacity())
}

fn cli_pill(look: Look, notices: &Notices, update: &AppUpdate, glyph: IconSize) -> Vec<El> {
    let t = look.t;
    let label = |words: String| text(words).font(look.ui(TEXT_12)).color(t.ink).nowrap();
    let app = notices.app_shown(update);
    let pending = notices.providers.iter().any(|item| item.status != Status::Done);
    let Some(pill) = update_pill(&notices.providers, usize::from(app)) else { return Vec::new() };
    match pill {
        Pill::Updating { label: words, percent, .. } => {
            let mut parts = vec![crate::ui::spinner(t, glyph.points() - 2.0), label(words)];
            parts.extend(percent.map(|percent| text(format!("{percent}%")).font(look.ui(TEXT_12)).color(t.ink3)));
            parts
        }
        Pill::Failed { label: words, .. } => vec![dot(t.red, 6.0).a11y_hidden(), label(words)],
        Pill::Done { .. } | Pill::Available { .. } if !pending && app => {
            vec![icons::glyph(&icons::GIFT, glyph, t.ink), label("Update available".into()), dot(t.ink, 6.0).a11y_hidden()]
        }
        Pill::Done { label: words } => vec![icons::glyph(&icons::TICK_02, glyph, t.green), label(words)],
        Pill::Available { providers, label: words } => {
            vec![logos(look, &providers, app, glyph), label(words), dot(t.ink, 6.0).a11y_hidden()]
        }
    }
}

fn pill(s: &State, look: Look, update: &AppUpdate, slot: bool) -> El {
    let t = look.t;
    let notices = &s.notices;
    let glyph = if slot { IconSize::S14 } else { IconSize::S18 };
    let app_pill = update.installing() || (update.downloading() && !notices.cli_busy()) || notices.mode(update) == Mode::App;
    let parts = if app_pill {
        let words = if update.downloading() { format!("Downloading update · {}%", update.percent()) } else { app_title(update).into() };
        let mut parts = vec![icons::glyph(&icons::GIFT, glyph, t.ink), text(words).font(look.ui(TEXT_12)).color(t.ink).nowrap()];
        parts.extend(update.ready().then(|| dot(t.ink, 6.0).a11y_hidden()));
        parts
    } else {
        cli_pill(look, notices, update, glyph)
    };
    let base =
        row().key("update/pill").role("button").label(title(notices, update)).focusable(true).center_y().radius(999.0).hover(t.hover);
    let base = if slot { base.h(24.0).gap(6.0).px(10.0) } else { base.gap(8.0).px(12.0).py(8.0) };
    base.children(parts).on_press(|s: &mut State| s.update_expand()).transition(Transition::opacity())
}

/// Where the notice sits: the key it rides above and the gap, or the window's bottom left.
fn slot(s: &State, look: Look) -> Option<(&'static str, f32)> {
    if s.review.diff.open && crate::workspace::panel::changes::shown(s) {
        return None;
    }
    if s.notices.notice.is_some() {
        return Some((NOTICE_KEY, 6.0));
    }
    if s.composer.new_chat.is_some() {
        let starters = crate::onboarding::starters::view(s, look).is_some();
        return Some(if starters { ("first-chat", 14.0) } else { ("new-chat/tray", 14.0) });
    }
    Some(("composer/dock", 12.0))
}

/// The composer's width, which the notice over it takes.
fn composer_width(s: &State, look: Look) -> f32 {
    let area = crate::workspace::chat_right(s) - crate::workspace::main_left(s);
    let inner = area - look.ap.column_inset(area) - crate::theme::appearance::COLUMN_PAD;
    inner.min(look.ap.column_width(f32::INFINITY)).max(0.0)
}

fn notice(s: &State, look: Look, words: &str) -> Option<El> {
    let t = look.t;
    let anchor = if s.composer.new_chat.is_some() { "new-chat/tray" } else { "composer/dock" };
    let surface = row()
        .key(NOTICE_KEY)
        .role("status")
        .label(words.to_string())
        .w(composer_width(s, look))
        .px(16.0)
        .py(8.0)
        .gap(12.0)
        .center_y()
        .radius(RADIUS_CARD)
        .fill(t.surface)
        .child(text(words.to_string()).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink).grow(1.0).min_w(0.0).wrap())
        .child(
            Button::new("notices/notice/dismiss", "Dismiss")
                .variant(Variant::Quiet)
                .size(Size::Xs)
                .on_press(|s: &mut State, _: &mut Tx| s.notice_dismiss())
                .build(look)
                .mr(-8.0),
        )
        .transition(Transition::offset(0.0, 8.0).combined(Transition::opacity()))
        .token_motion(spring(SWAP, look.ap.motion));
    Some(with_shadows(surface, shadow_overlay(t)).anchored(anchor, Side::Top, Align::Center, 8.0))
}

fn release_notes(look: Look, version: &str, layer: &mut Layer) {
    let description = format!("Milagre v{version}");
    let body = col().w_full().pb(4.0).child(
        row()
            .w_full()
            .gap(12.0)
            .center_y()
            .padding(12.0)
            .radius(RADIUS_CARD)
            .fill(look.t.red_tint)
            .child(provider::error_line(look, "Could not load release notes. Check your connection and try again.").grow(1.0))
            .child(Button::new("update/notes/retry", "Try again").variant(Variant::Secondary).size(Size::Sm).build(look)),
    );
    let close =
        Button::new("update/notes/close", "Close").variant(Variant::Secondary).on_press(|s: &mut State, _: &mut Tx| s.update_notes(false));
    let spec = DialogSpec { key: "update/notes", title: "What's new", description: Some(&description), width: 600.0, bar: false };
    dialog(look, spec, body, vec![close.build(look)], |s: &mut State, _: &mut Tx| s.update_notes(false), layer);
}

/// The notice over the composer, the update pill or card (not while the composer's `@` or `/` tray covers its place), and
/// the release notes.
pub fn overlay(s: &State, look: Look, layer: &mut Layer) {
    let t = look.t;
    if let Some((words, _)) = &s.notices.notice {
        layer.extend(notice(s, look, words));
    }
    let update = s.host.updates.state();
    let at = slot(s, look);
    let under_menu = at.is_some() && s.composer.open_menu().is_some();
    if s.notices.shown(update) && !under_menu {
        let open = s.notices.open(update);
        if open && !update.installing() {
            layer.push(rune_kit::scrim_tx("update/scrim", |s: &mut State, _: &mut Tx| s.update_close()));
        }
        let face = if open { card(s, look, update) } else { pill(s, look, update, at.is_some()) };
        let surface = el()
            .key("update/notice")
            .radius(if open { CARD_RADIUS } else { 999.0 })
            .fill(t.surface)
            .clip_rounded(if open { CARD_RADIUS } else { 999.0 })
            .child(face)
            .token_motion(spring(SWAP, look.ap.motion));
        let surface = if open {
            with_shadows(surface, shadow_overlay(t))
        } else if at.is_some() {
            surface.border(1.0, t.line_strong)
        } else {
            with_shadows(surface, shadow_btn(t))
        };
        layer.push(match at {
            Some((anchor, gap)) => surface.anchored(anchor, Side::Top, Align::Center, gap),
            None => col().absolute(0.0, 0.0).w(s.window()[0]).h(s.window()[1]).justify_end().items_start().padding(16.0).child(surface),
        });
    }
    if let Some(version) = &s.notices.notes {
        release_notes(look, version, layer);
    }
}
