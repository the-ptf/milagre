//! The picker's footer (`ModelPickerFooter.tsx`): Fast mode, the picked provider's account for the Project, and the
//! agent permissions menu, which opens above it.

use rune::{Color, El, Icon, Tx, el, row, text};
use rune_kit::{Menu, MenuItem, Placement};

use super::state::Accounts;
use super::{rows, shown_provider};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::logic::copy::model_copy::{PermissionIcon, PermissionMode as Mode};
use crate::logic::identity::providers::{account_type, provider_name};
use crate::settings::accounts::model::{Account, AccountState, ScopeGroup};
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_SM, HEADER_HEIGHT};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, weight};
use crate::ui::chip::{Chip, ChipKind};
use crate::ui::overlay::{Layer, overlay_kit};
use crate::workspace::chat::composer::bar::mode;
use crate::data::PermissionMode;

const PERMISSIONS: &str = "composer/picker/permissions";
const ACCOUNTS: &str = "composer/picker/account";
const PERMISSIONS_WIDTH: f32 = 220.0;
const ACCOUNTS_WIDTH: f32 = 260.0;
const ACCOUNT_NAME_MAX: f32 = 132.0;

fn permission_icon(permission: Mode) -> &'static Icon {
    match permission.presentation().icon {
        PermissionIcon::Shield => &icons::SHIELD_01,
        PermissionIcon::SecurityCheck => &icons::SECURITY_CHECK,
        PermissionIcon::ShieldAlert => &icons::SHIELD_ALERT,
    }
}

/// `Select variant="chip"`: a `field` chip with a chevron.
fn chip(look: Look, key: String, label: String, open: bool, ink: Color, parts: impl IntoIterator<Item = El>) -> El {
    let t = look.t;
    let chip = row()
        .key(key)
        .role("button")
        .label(label)
        .focusable(true)
        .h(CONTROL_SM)
        .pl(10.0)
        .pr(8.0)
        .gap(6.0)
        .items_center()
        .radius(CONTROL_SM / 2.0)
        .no_window_drag()
        .children(parts)
        .child(icons::glyph(&icons::ARROW_DOWN_01, IconSize::S12, t.ink3))
        .expanded(open)
        .has_popup(rune::HasPopup::Menu);
    let _ = ink;
    if open { chip.fill(t.hover2) } else { chip.fill(t.field).hover(t.hover) }
}

fn permissions(s: &State, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let c = &s.composer;
    let current = mode(c.permission);
    let ink = if current == Mode::Full { t.orange_ink } else { t.ink2 };
    let open = c.picker.permissions;
    let trigger = chip(
        look,
        format!("{PERMISSIONS}-value"),
        format!("Agent permissions: {}", current.name()),
        open,
        ink,
        [
            icons::glyph(permission_icon(current), IconSize::S16, ink),
            text(current.label()).font(look.ui(weight(TEXT_12, MEDIUM))).color(ink).nowrap(),
        ],
    )
    .on_press(|s: &mut State| s.composer.picker.permissions = !s.composer.picker.permissions);
    let mut menu = Menu::new(PERMISSIONS)
        .label("Agent permissions")
        .trigger(trigger)
        .open(open)
        .placement(Placement::TopEnd)
        .min_width(PERMISSIONS_WIDTH)
        .on_close(|s: &mut State| s.composer.picker.permissions = false);
    for (i, permission) in [PermissionMode::Ask, PermissionMode::Auto, PermissionMode::Full].into_iter().enumerate() {
        let shown = mode(permission);
        let icon_ink = if shown == Mode::Full { t.orange_ink } else { t.ink2 };
        menu = menu.item(
            MenuItem::new(shown.name())
                .key(format!("{PERMISSIONS}/{i}"))
                .checked(permission == c.permission)
                .lead(el().size(20.0, 20.0).center().child(icons::glyph(permission_icon(shown), IconSize::S16, icon_ink)))
                .on_select(move |s: &mut State| {
                    s.composer.permission = permission;
                    s.composer.picker.permissions = false;
                }),
        );
    }
    menu.build(&overlay_kit(look), layer)
}

/// One entry of the account menu (`accountMenuOptions`).
struct Choice {
    value: String,
    label: String,
    trailing: Option<String>,
    disabled: bool,
}

fn name(account: Option<&Account>) -> String {
    account.map(|account| account.name().to_owned()).unwrap_or_default()
}

fn choices(group: &ScopeGroup) -> Vec<Choice> {
    let default = name(group.default_account());
    let missing = group.account_id.as_ref().filter(|id| !group.accounts.iter().any(|account| &account.id == *id));
    let mut all = vec![Choice {
        value: String::new(),
        label: if default.is_empty() { "Computer default".into() } else { default },
        trailing: Some("Default".into()),
        disabled: false,
    }];
    all.extend(missing.map(|id| Choice { value: id.clone(), label: "Unavailable account".into(), trailing: None, disabled: true }));
    all.extend(group.accounts.iter().map(|account| Choice {
        value: account.id.clone(),
        label: if account.missing { "Unavailable account".into() } else { name(Some(account)) },
        trailing: if account.missing {
            Some("Removed".into())
        } else if account.state == AccountState::Ready {
            account_type(account.plan.as_deref()).map(|kind| kind.label().to_owned())
        } else {
            Some(account.state.status_label().to_owned())
        },
        disabled: account.missing || account.state != AccountState::Ready,
    }));
    all
}

fn accounts(look: Look, picker: &Accounts, open: bool, provider: &'static str, layer: &mut Layer) -> Option<El> {
    let t = look.t;
    let notice = picker.error.clone().or_else(|| picker.warnings.get(provider).cloned());
    if let Some(notice) = notice {
        return Some(
            row()
                .key(format!("{ACCOUNTS}-alert"))
                .role("alert")
                .min_w(0.0)
                .shrink()
                .gap(4.0)
                .items_center()
                .px(6.0)
                .child(text(notice.clone()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.red_ink).truncate().shrink().help(notice))
                .child(
                    text("Retry")
                        .key(format!("{ACCOUNTS}-retry"))
                        .role("button")
                        .font(look.ui(weight(TEXT_12, REGULAR)))
                        .color(t.red_ink)
                        .on_press(|s: &mut State| s.picker_read_accounts(true)),
                ),
        );
    }
    let group = picker.snapshot.as_ref()?.providers.iter().find(|group| group.provider == provider)?;
    let options = choices(group);
    let current = group.account_id.clone().unwrap_or_default();
    let picked = options.iter().find(|option| option.value == current).or(options.first())?;
    let label = format!("{} account", provider_name(Some(provider)));
    let trigger = chip(
        look,
        format!("{ACCOUNTS}-value"),
        label.clone(),
        open,
        t.ink2,
        [
            icons::glyph(&icons::USER, IconSize::S14, t.ink2),
            text(picked.label.clone()).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2).truncate().max_w(ACCOUNT_NAME_MAX),
        ],
    )
    .on_press(|s: &mut State| s.composer.picker.accounts_menu = !s.composer.picker.accounts_menu);
    let trigger = if picker.busy { trigger.opacity(crate::ui::button::DISABLED_OPACITY).disabled(true) } else { trigger };
    let mut menu = Menu::new(ACCOUNTS)
        .label(label)
        .trigger(trigger)
        .open(open && !picker.busy)
        .placement(Placement::TopStart)
        .min_width(ACCOUNTS_WIDTH)
        .on_close(|s: &mut State| s.composer.picker.accounts_menu = false);
    for (i, option) in options.iter().enumerate() {
        let mut item = MenuItem::new(option.label.clone()).key(format!("{ACCOUNTS}/{i}")).checked(option.value == current);
        if let Some(trailing) = &option.trailing {
            item = item.badge(trailing.clone());
        }
        if !option.disabled {
            let id = (!option.value.is_empty()).then(|| option.value.clone());
            item = item.on_select(move |s: &mut State| {
                s.composer.picker.accounts_menu = false;
                s.picker_assign_account(provider, id.clone());
            });
        }
        menu = menu.item(item);
    }
    menu = menu.separator().item(
        MenuItem::new("Accounts\u{2026}").key(format!("{ACCOUNTS}/settings")).icon(&icons::SETTINGS_01).on_select(|s: &mut State| {
            s.composer.picker.accounts_menu = false;
            s.surfaces.close();
            s.open_settings(Some(crate::settings::nav::Section::Accounts));
        }),
    );
    Some(el().key(format!("{ACCOUNTS}-chip")).shrink().min_w(0.0).child(menu.build(&overlay_kit(look), layer)))
}

pub fn view(s: &State, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let c = &s.composer;
    let picker = &c.picker;
    let selected = c.model_option();
    let mixed = rows(c).mixed;
    let provider = if mixed { selected.provider } else { shown_provider(c) };
    let fast = selected.fast_mode.then(|| {
        Chip::new("composer/picker/fast", "Fast")
            .kind(ChipKind::Filter)
            .icon(&icons::FLASH)
            .checked(c.fast)
            .on_press(|s: &mut State, _: &mut Tx| s.composer.fast = !s.composer.fast)
            .build(look)
    });
    row()
        .key("composer/picker/footer")
        .w_full()
        .h(HEADER_HEIGHT)
        .px(8.0)
        .gap(4.0)
        .items_center()
        .border_sides([1.0, 0.0, 0.0, 0.0], t.line)
        .children(fast)
        .children(accounts(look, &picker.accounts, picker.accounts_menu, provider, layer))
        .child(el().grow(1.0))
        .child(permissions(s, look, layer))
}
