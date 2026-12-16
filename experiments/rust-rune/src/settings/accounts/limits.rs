//! The Usage limits rule (`settings/LimitAutoSwitchSetting.tsx`'s `UsageLimitsDetail`): continue when a limit resets,
//! switch accounts at a limit with the order it switches in, and the ban-risk confirmation.

use rune::{El, Tx, col, el, row, text};

use super::State;
use super::list::switch_order;
use super::parts::{detail, detail_header, detail_row, header_note, header_title};
use crate::icons::{self, IconSize};
use crate::settings::rows::{check_box, secondary};
use crate::settings::styles::Styled;
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, TEXT_13, weight};
use crate::ui::button::{Button, DISABLED_OPACITY, Variant};
use crate::ui::overlay::Layer;
use crate::ui::overlay::dialog::{DialogSpec, dialog};
use crate::workspace::chat::composer::catalog::logo;

pub const RESUME_TITLE: &str = "Continue when the limit resets";
pub const RESUME_DESCRIPTION: &str = "When no other account can take over, continue the Chat at the reset time, up to a day later.";
pub const SWITCH_TITLE: &str = "Switch accounts at usage limits";
pub const SWITCH_DESCRIPTION: &str =
    "Move the Project to the next signed-in account and keep going. Providers may suspend accounts that do this.";
pub const ORDER_WITH: &str = "Each provider moves to its next signed-in account, in list order. A limited one is skipped until it resets.";
pub const ORDER_WITHOUT: &str = "Nothing to switch to yet: sign in to a second account of the same provider.";
pub const BAN_TITLE: &str = "Switch accounts automatically?";
pub const BAN_HEADLINE: &str = "This can get your accounts suspended or banned";
pub const BAN_DETAIL: &str = "Anthropic and OpenAI don't allow using several accounts to get around usage limits. If they detect it, they can suspend or ban every account involved.";

fn checkbox(look: Look, key: &str, label: &str, on: bool, saving: bool, press: impl Fn(&mut State) + 'static) -> El {
    let e = row().key(key).role("checkbox").label(label).checked(on).justify_end().no_window_drag().child(check_box(look, on));
    if saving { e.layer_opacity(DISABLED_OPACITY).disabled(true) } else { e.focusable(true).on_press(move |s: &mut State| press(s)) }
}

/// The rule's detail.
pub fn view(s: &State, look: Look) -> El {
    let t = look.t;
    let page = &s.settings.pages.accounts;
    let header = detail_header(
        look,
        el().size(40.0, 40.0).radius(RADIUS_CARD).fill(t.field).center().a11y_hidden().child(icons::glyph(
            &icons::DASHBOARD_SPEED_02,
            IconSize::S18,
            t.ink2,
        )),
        header_title(look, "Usage limits"),
        header_note(look, "What a Chat does when its plan's limit is reached"),
    );
    let mut rows = Vec::new();
    if let Some(resume) = page.resume {
        rows.push(detail_row(
            look,
            "settings/accounts/limits/resume",
            RESUME_TITLE,
            Some(RESUME_DESCRIPTION.into()),
            Some(checkbox(look, "settings/accounts/limits/resume-box", RESUME_TITLE, resume, page.limits_saving, move |s| {
                s.accounts_set_resume(!resume)
            })),
            false,
        ));
    }
    if let Some(on) = page.auto_switch {
        rows.push(detail_row(
            look,
            "settings/accounts/limits/switch",
            SWITCH_TITLE,
            Some(SWITCH_DESCRIPTION.into()),
            Some(checkbox(look, "settings/accounts/limits/switch-box", SWITCH_TITLE, on, page.limits_saving, move |s| {
                if on {
                    s.accounts_set_auto_switch(false);
                } else {
                    s.settings.pages.accounts.confirming = true;
                }
            })),
            false,
        ));
        if on {
            let providers = page.snapshot.as_ref().map(switch_order).unwrap_or_default();
            let list = (!providers.is_empty()).then(|| {
                providers.iter().fold(col().gap(6.0).w_full(), |list, (provider, names)| {
                    list.child(
                        row()
                            .gap(6.0)
                            .center_y()
                            .flex_wrap()
                            .child(logo(provider, 14.0, t.ink))
                            .child(text(names.join(" → ")).regular13(look)),
                    )
                })
            });
            let stacked = list.is_some();
            rows.push(detail_row(
                look,
                "settings/accounts/limits/order",
                "Switch order",
                Some(if stacked { ORDER_WITH } else { ORDER_WITHOUT }.into()),
                list,
                stacked,
            ));
        }
    }
    if let Some(error) = &page.limits_error {
        rows.push(text(error.clone()).error12(look).role("alert").px(24.0).py(12.0).w_full().wrap());
    }
    detail(look, "settings/accounts/limits", "Usage limits", header, rows)
}

/// The ban-risk confirmation while it is open.
pub fn confirm(s: &State, look: Look, layer: &mut Layer) {
    if !s.settings.pages.accounts.confirming {
        return;
    }
    let t = look.t;
    let body = col()
        .key("settings/accounts/ban-risk")
        .role("alert")
        .w_full()
        .gap(4.0)
        .padding(12.0)
        .radius(RADIUS_CONTROL)
        .fill(t.red_tint)
        .child(text(BAN_HEADLINE).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.red_ink).w_full().wrap())
        .child(text(BAN_DETAIL).body12(look).w_full().wrap());
    let keep = secondary("settings/accounts/ban-keep", "Keep it off")
        .on_press(|s: &mut State, _: &mut Tx| s.settings.pages.accounts.confirming = false)
        .build(look);
    let anyway = Button::new("settings/accounts/ban-confirm", "Turn on anyway")
        .variant(Variant::Danger)
        .on_press(|s: &mut State, _: &mut Tx| {
            s.settings.pages.accounts.confirming = false;
            s.accounts_set_auto_switch(true);
        })
        .build(look);
    dialog(
        look,
        DialogSpec { key: "settings/accounts/ban-dialog", title: BAN_TITLE, description: None, width: 480.0, bar: false },
        body,
        vec![keep, anyway],
        |s: &mut State, _: &mut Tx| s.settings.pages.accounts.confirming = false,
        layer,
    );
}
