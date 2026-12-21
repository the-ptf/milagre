//! The footer button and its popover (`ComputerUpdatesButton.tsx`): "Updates" over one group per computer, each with
//! its tools, and Update All at the foot.

use rune::{El, Tx, col, el, row, text};
use rune_kit::{Placement, popover, scrim_tx};

use super::offers::{Action, Group, Offer, Status, Tool, group_action};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::elevation::{shadow_raised, with_shadows};
use crate::theme::metrics::{CONTROL_MD, RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_12, TEXT_13, TEXT_15, weight};
use crate::ui::button::{Button, IconButton, IconSide};
use crate::ui::overlay::popover::{GAP, trigger_key};
use crate::ui::overlay::{Layer, overlay_kit};
use crate::workspace::chat::composer::catalog::logo;

pub const BUTTON: &str = "sidebar/updates";
pub const POPOVER: &str = "sidebar/updates-popover";
const WIDTH: f32 = 380.0;
const MAX_HEIGHT: f32 = 560.0;
const DOT: f32 = 6.0;
const DOT_INSET: f32 = 4.0;
const LINE: f32 = 32.0;
/// The header (`h-11`), its rule, and the foot with its rule (`py-3` around a 32 button).
const HEAD: f32 = 45.0;
const FOOT: f32 = 57.0;

/// The Computers with updates button: only while some computer has a row.
pub fn button(s: &State, look: Look) -> Option<El> {
    if s.updates_groups().is_empty() {
        return None;
    }
    let t = look.t;
    let button = IconButton::new(BUTTON, &icons::COMPUTER_ARROW_UP, "Computers with updates")
        .size(IconSide::S32)
        .expanded(s.surfaces.is_open(POPOVER))
        .on_press(|s: &mut State, _: &mut Tx| {
            if !s.surfaces.is_open(POPOVER) {
                s.updates_refresh_all();
            }
            s.surfaces.toggle(POPOVER);
        })
        .build(look);
    Some(
        el().key(trigger_key(POPOVER))
            .child(button)
            .child(crate::ui::dot(t.orange, DOT).absolute(CONTROL_MD - DOT_INSET - DOT, DOT_INSET).key("sidebar/updates-dot")),
    )
}

fn actions(look: Look, key: &str, name: &str, rows: Vec<Offer>, tool: Option<Tool>, disabled: bool) -> El {
    let retry = rows.iter().all(|row| row.status == Status::Failed);
    let host = rows.first().map(|row| row.host.clone()).unwrap_or_default();
    let dismiss = IconButton::new(format!("{key}/dismiss"), &icons::CLOCK_01, format!("Dismiss {name} for 48 hours"))
        .size(IconSide::S24)
        .on_press(move |s: &mut State, _: &mut Tx| s.updates_snooze(&host, tool))
        .build(look);
    let update = IconButton::new(
        format!("{key}/update"),
        if retry { &icons::REFRESH_CW } else { &icons::DOWNLOAD_04 },
        format!("{} {name}", if retry { "Retry" } else { "Update" }),
    )
    .size(IconSide::S24)
    .disabled(disabled)
    .on_press(move |s: &mut State, _: &mut Tx| s.updates_update(rows.clone()))
    .build(look);
    row().key(format!("{key}/actions")).gap(0.0).pl(4.0).child(dismiss).child(update)
}

fn progress(look: Look, offer: &Offer) -> El {
    let t = look.t;
    let words = look.ui(weight(TEXT_12, REGULAR));
    match offer.status {
        Status::Done => row()
            .role("status")
            .gap(4.0)
            .items_center()
            .child(icons::glyph(&icons::TICK_02, IconSize::S14, t.green_ink))
            .child(text("Updated").font(words).color(t.green_ink)),
        Status::Queued => text("Queued").font(words).color(t.ink2),
        _ => row()
            .role("status")
            .gap(4.0)
            .items_center()
            .child(crate::ui::spinner(t, 12.0))
            .children(offer.percent.map(|percent| text(format!("{percent}%")).font(words).color(t.ink2))),
    }
}

fn line(look: Look, key: String, hover: bool) -> El {
    let t = look.t;
    let e = row().key(key).h(LINE).px(8.0).items_center().radius(RADIUS_CONTROL).hover(t.hover);
    if hover { e.fill(t.hover) } else { e }
}

fn tool_row(s: &State, look: Look, offer: &Offer, disabled: bool) -> El {
    let t = look.t;
    let key = format!("updates/{}/{}", offer.host, offer.tool.id());
    let mark = match offer.tool {
        Tool::Milagre => icons::glyph(&icons::GIFT, IconSize::S16, t.ink),
        tool => logo(tool.id(), 16.0, t.ink),
    };
    let hovered = s.notices.updates.hovered(&key);
    let failed = offer.status == Status::Failed;
    let versions = row()
        .gap(4.0)
        .items_center()
        .min_w(0.0)
        .pl(8.0)
        .child(text(offer.from.clone()).font(look.ui(TEXT_12)).color(t.ink3).nowrap().truncate())
        .child(text("\u{2192}").font(look.ui(TEXT_12)).color(t.ink3))
        .child(text(offer.version.clone()).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink).nowrap().truncate());
    let hover_key = key.clone();
    let end = if offer.actionable() {
        (hovered || failed).then(|| actions(look, &key, offer.tool.name(), vec![offer.clone()], Some(offer.tool), disabled))
    } else {
        Some(progress(look, offer).ml(8.0))
    };
    line(look, key.clone(), hovered)
        .ml(24.0)
        .on_hover_change(move |s: &mut State, on: bool, tx: &mut Tx| s.updates_hover(&hover_key, on, tx))
        .child(mark)
        .child(text(offer.tool.name()).font(look.ui(TEXT_13)).color(t.ink).nowrap().truncate().ml(8.0))
        .children(failed.then(|| {
            row()
                .key(format!("{key}/error"))
                .role("img")
                .label(offer.error.clone().unwrap_or_else(|| super::offers::FAILED.to_owned()))
                .ml(2.0)
                .child(icons::glyph(&icons::ALERT_02, IconSize::S14, t.red_ink))
        }))
        .child(el().grow(1.0))
        .child(versions)
        .children(end)
}

fn group_view(s: &State, look: Look, group: &Group, first: bool) -> El {
    let t = look.t;
    let target = &group.target;
    let rows = &group.rows;
    let pending: Vec<Offer> = rows.iter().filter(|row| row.actionable()).cloned().collect();
    let active = rows.iter().any(Offer::running);
    let disabled = target.offline || rows.iter().any(Offer::blocks_install);
    let key = format!("updates/{}", target.id);
    let hovered = s.notices.updates.hovered(&key);
    let hover_key = key.clone();
    let head = line(look, key.clone(), hovered)
        .on_hover_change(move |s: &mut State, on: bool, tx: &mut Tx| s.updates_hover(&hover_key, on, tx))
        .child(icons::glyph(if target.local { &icons::LAPTOP } else { &icons::COMPUTER }, IconSize::S16, t.ink2))
        .child(text(target.name.clone()).font(look.ui(weight(TEXT_13, SEMIBOLD))).color(t.ink).nowrap().truncate().ml(8.0))
        .children(target.local.then(|| text("This computer").font(look.ui(TEXT_12)).color(t.ink3).nowrap().truncate().ml(8.0)))
        .child(el().grow(1.0))
        .children((active && rows.len() > 1).then(|| {
            let done = rows.iter().filter(|row| row.status == Status::Done).count();
            text(format!("{done} of {}", rows.len())).font(look.ui(TEXT_12)).color(t.ink3)
        }))
        .children((!active && !pending.is_empty() && hovered).then(|| actions(look, &key, &target.name, pending, None, disabled)));
    col()
        .key(format!("updates/group/{}", target.id))
        .w_full()
        .children((!first).then(|| el().key(format!("{key}/divider")).h(1.0).mx(8.0).fill(t.line)))
        .child(col().py(6.0).child(head).children(rows.iter().map(|offer| tool_row(s, look, offer, disabled))))
}

fn panel(s: &State, look: Look, groups: &[Group], max: f32) -> El {
    let t = look.t;
    let Action { pending, busy, retry, label } = group_action(groups);
    let header = row()
        .h(44.0)
        .pl(16.0)
        .pr(10.0)
        .items_center()
        .justify_between()
        .child(text("Updates").font(look.ui(weight(TEXT_15, SEMIBOLD))).color(t.ink).role("heading").level(2))
        .child(
            IconButton::new("updates/close", &icons::CANCEL_01, "Close updates")
                .on_press(|s: &mut State, _: &mut Tx| s.surfaces.close())
                .build(look),
        );
    let list = col().px(8.0).children(groups.iter().enumerate().map(|(index, group)| group_view(s, look, group, index == 0)));
    let update = Button::new("updates/all", label)
        .disabled(busy || pending.is_empty())
        .icon(if retry { &icons::REFRESH_CW } else { &icons::DOWNLOAD_04 })
        .on_press(move |s: &mut State, _: &mut Tx| s.updates_update(pending.clone()))
        .build(look)
        .w_full();
    let foot = col().px(16.0).py(12.0).child(update);
    let body = list.key("updates/scroll").scroll(rune::ScrollSpec::default()).max_h((max - HEAD - FOOT).max(CONTROL_MD)).min_h(0.0);
    let surface = col()
        .key(POPOVER)
        .role("dialog")
        .label("Updates")
        .w(WIDTH)
        .max_h(max)
        .radius(RADIUS_CARD)
        .fill(t.surface)
        .clip_rounded(RADIUS_CARD)
        .child(header)
        .child(el().h(1.0).w_full().fill(t.line))
        .child(body)
        .child(el().h(1.0).w_full().fill(t.line))
        .child(foot)
        .on_escape(|s: &mut State, _: &mut Tx| s.surfaces.close())
        .focus_return(trigger_key(POPOVER));
    with_shadows(surface, shadow_raised(t))
}

/// The open popover, over its button.
pub fn overlay(s: &State, look: Look, layer: &mut Layer) {
    if !s.surfaces.is_open(POPOVER) {
        return;
    }
    let groups = s.updates_groups();
    if groups.is_empty() {
        return;
    }
    layer.push(scrim_tx(format!("{POPOVER}-scrim"), |s: &mut State, _: &mut Tx| s.surfaces.close()));
    let max = MAX_HEIGHT.min(s.window()[1] - 96.0);
    let placement = if *s.sidebar_open { Placement::TopStart } else { Placement::RightEnd };
    layer.push(popover::anchored(&overlay_kit(look), panel(s, look, &groups, max), &trigger_key(POPOVER), placement, GAP));
}
