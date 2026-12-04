//! This Mac › Computer use (`ComputerUseSettings.tsx`): the switch, the agent's cursor, the macOS permissions, the apps
//! agents never use.

use rune::{El, col, el, row, text};
use serde_json::json;

use super::model::permission_missing;
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::settings::devices::phone::link;
use crate::settings::rows::{check, group};
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CONTROL;
use crate::theme::typography::{SEMIBOLD, TEXT_12, TEXT_13, TEXT_22, weight};
use crate::ui::button::{Button, Size, Variant};

const AGENT_DESKTOP_URL: &str = "https://github.com/vercel-labs/agent-desktop";

fn header(look: Look, parent: &str) -> El {
    let t = look.t;
    let back = el()
        .key("settings/computers/computer-use/back")
        .role("button")
        .label(format!("Back to {parent}"))
        .size(28.0, 28.0)
        .radius(RADIUS_CONTROL)
        .fill(t.field)
        .hover(t.hover)
        .center()
        .on_press(|s: &mut State| s.computer_use_open(false))
        .child(icons::glyph(&icons::ARROW_LEFT_01, IconSize::S16, t.ink2));
    let title = look.ui(weight(TEXT_22, SEMIBOLD));
    row().gap(12.0).center_y().child(back).child(
        row()
            .role("heading")
            .gap(8.0)
            .center_y()
            .min_w(0.0)
            .child(text(parent.to_string()).font(title).color(t.ink3).truncate())
            .child(icons::glyph(&icons::ARROW_RIGHT_01, IconSize::S16, t.ink3))
            .child(text("Computer use").font(title).color(t.ink)),
    )
}

fn permission(look: Look, key: &str, label: &str, state: &str) -> El {
    let t = look.t;
    let missing = permission_missing(state);
    let action = if missing {
        Button::new(format!("settings/computers/grant/{key}"), "Grant")
            .variant(Variant::Secondary)
            .size(Size::Xs)
            .on_press(|s: &mut State, _| s.computer_use_grant())
            .build(look)
    } else {
        text("Granted").font(look.ui(TEXT_12)).color(t.ink3)
    };
    row()
        .key(format!("settings/computers/permission/{key}"))
        .min_h(48.0)
        .w_full()
        .px(16.0)
        .py(8.0)
        .gap(10.0)
        .center_y()
        .child(icons::glyph(
            if missing { &icons::ALERT_CIRCLE } else { &icons::CHECKMARK_CIRCLE_02 },
            IconSize::S16,
            if missing { t.orange_ink } else { t.green_ink },
        ))
        .child(text(label.to_string()).font(look.ui(TEXT_13)).color(t.ink).grow(1.0).min_w(0.0).wrap())
        .child(action)
}

pub fn page(s: &State, look: Look) -> El {
    let t = look.t;
    let page = &s.settings.pages.computers;
    let mut out = col().w_full().key("settings/computers/computer-use").child(header(look, &page.this_mac));
    if let Some(status) = &page.computer_use {
        let on = status.enabled && status.supported;
        let supported = status.supported;
        let mut rows = vec![check(
            look,
            s,
            "Computer use",
            Some(
                "Agents can see and operate apps on this computer. They ask before each new app, and never move your pointer or take focus.",
            ),
            status.enabled,
            move |s, enabled| {
                if supported {
                    s.computer_use_save(json!({ "enabled": enabled }));
                }
            },
        )];
        if on {
            rows.push(check(
                look,
                s,
                "Show the agent's cursor",
                Some("Draw Milagre's cursor and the current step on the screen while an agent acts. Your own pointer never moves."),
                status.cursor,
                |s, cursor| s.computer_use_save(json!({ "cursor": cursor })),
            ));
        }
        out = out.child(group(look, s, None, (!supported).then_some("Not available on this computer."), rows));
        if on && let Some((accessibility, screen)) = &status.permissions {
            out = out.child(group(
                look,
                s,
                Some("Permissions"),
                Some("macOS grants these to Milagre, the app that runs agent-desktop. Grant opens System Settings at the missing one."),
                vec![
                    permission(look, "accessibility", "Accessibility, to read and operate apps", accessibility),
                    permission(look, "screen-recording", "Screen Recording, for the live screen in Chats", screen),
                ],
            ));
        }
        if on {
            let footer = format!("Uses agent-desktop {} by Vercel Labs. Apps you allow stay allowed only in that Chat.", status.version);
            let apps = text(status.blocked_apps.join(", ")).font(look.ui(TEXT_13)).color(t.ink2).px(16.0).py(12.0).w_full().wrap();
            out = out.child(group(look, s, Some("Never used by agents"), Some(&footer), vec![apps])).child(
                row().mt(12.0).px(4.0).child(link(
                    look,
                    "settings/computers/agent-desktop",
                    "About agent-desktop",
                    AGENT_DESKTOP_URL,
                    false,
                )),
            );
        }
    }
    if let Some(error) = &page.computer_use_error {
        out = out.child(text(error.clone()).role("alert").font(look.ui(TEXT_12)).color(t.red_ink).mt(12.0).px(4.0).w_full().wrap());
    }
    out
}
