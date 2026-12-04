//! The bar under the prompt (`PromptComposer.tsx`'s grid): the paperclip, the model chip (the provider's mark, the
//! model, "· effort" and a flash for fast mode) that opens the picker, the permission chip, the context meter with
//! its hover card, and the send button that turns into Stop while a turn runs with nothing to send.

use rune::{El, Tx, el, row, text};

use super::{SendAction, catalog, context, picker};
use crate::app::State;
use crate::data::PermissionMode;
use crate::icons::{self, IconSize};
use crate::logic::copy::model_copy::{PermissionMode as Mode, effort_copy};
use crate::theme::Look;
use crate::theme::metrics::CONTROL_SM;
use crate::theme::typography::{MEDIUM, TEXT_12, weight};
use crate::ui::button::{DISABLED_OPACITY, IconButton, IconSide};
use crate::ui::chip::Chip;
use crate::ui::motion::PRESS_SCALE;
use crate::ui::overlay::menu::{action, menu};
use crate::ui::overlay::{Layer, Spot};

/// The send button's side and its stop square.
pub const SEND_BUTTON: f32 = 28.0;
const STOP_SQUARE: f32 = 10.0;

/// The model chip's key and the picker's surface key.
pub const MODEL_CHIP: &str = "composer/model";
pub const PERMISSION: &str = "composer/permission";

fn mode(permission: PermissionMode) -> Mode {
    match permission {
        PermissionMode::Ask => Mode::Ask,
        PermissionMode::Auto => Mode::Auto,
        PermissionMode::Full => Mode::Full,
    }
}

/// The model chip's words: "Opus 5.5 · High".
pub fn model_label(model: &catalog::ModelOption, effort: Option<&str>) -> String {
    match effort {
        Some(effort) => format!("{} \u{b7} {}", model.name, effort_copy(effort).name),
        None => model.name.to_owned(),
    }
}

/// The model chip, a trigger as `Chip` draws one, with the provider's mark in front.
pub fn model_chip(s: &State, look: Look) -> El {
    let t = look.t;
    let c = &s.composer;
    let model = c.model_option();
    let open = s.surfaces.is_open(MODEL_CHIP);
    let chip = row()
        .key(format!("{MODEL_CHIP}-chip"))
        .role("button")
        .label(format!("Model: {}", model_label(model, c.effort)))
        .h(CONTROL_SM)
        .pl(8.0)
        .pr(8.0)
        .gap(6.0)
        .center_y()
        .radius(CONTROL_SM / 2.0)
        .press_scale(PRESS_SCALE)
        .child(catalog::logo(c.provider, 14.0, t.ink2))
        .child(text(model_label(model, c.effort)).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2).nowrap())
        .children(c.fast.then(|| icons::glyph(&icons::FLASH, IconSize::S12, t.orange_ink)))
        .child(icons::glyph(&icons::ARROW_DOWN_01, IconSize::S12, t.ink3));
    if open { chip.fill(t.hover2) } else { chip.hover(t.hover).press(t.hover2) }
}

fn permission_chip(s: &State, look: Look, layer: &mut Layer) -> El {
    let current = mode(s.composer.permission);
    let spot = Spot::of(&s.surfaces, PERMISSION, "Permissions");
    let trigger = Chip::new(format!("{PERMISSION}-chip"), current.label()).icon(&icons::SHIELD_01).menu(spot.open).build(look);
    menu(
        look,
        spot,
        trigger,
        move |m| {
            [PermissionMode::Ask, PermissionMode::Auto, PermissionMode::Full].into_iter().fold(m, |m, permission| {
                let item = action(
                    mode(permission).name(),
                    |s: &mut State| &mut s.surfaces,
                    move |s: &mut State, _| {
                        s.composer.permission = permission;
                    },
                )
                .checked(permission == mode_back(current));
                m.item(item)
            })
        },
        |s: &mut State| &mut s.surfaces,
        layer,
    )
}

fn mode_back(mode: Mode) -> PermissionMode {
    match mode {
        Mode::Ask => PermissionMode::Ask,
        Mode::Auto => PermissionMode::Auto,
        Mode::Full => PermissionMode::Full,
    }
}

/// The send or stop button.
pub fn send_button(s: &State, look: Look) -> El {
    let t = look.t;
    let state = s.composer.send_state();
    let action = state.button();
    let fill = if s.composer.ultracode { t.purple } else { t.ink };
    let mark = match action {
        SendAction::Stop => el().key("composer/send/stop").size(STOP_SQUARE, STOP_SQUARE).radius(2.0).fill(t.on_ink),
        _ => icons::glyph(&icons::ARROW_UP_02, IconSize::S16, t.on_ink).key("composer/send/arrow"),
    };
    let button = el()
        .key("composer/send")
        .size(SEND_BUTTON, SEND_BUTTON)
        .radius(SEND_BUTTON / 2.0)
        .fill(fill)
        .center()
        .role("button")
        .label(state.label())
        .no_window_drag()
        .child(mark);
    if action == SendAction::Nothing {
        return button.opacity(DISABLED_OPACITY).disabled(true);
    }
    button
        .press_scale(PRESS_SCALE)
        .hover_fill(fill.alpha(fill.a * 0.9))
        .on_press_tx(|s: &mut State, tx: &mut Tx| s.composer_send_button(tx))
}

/// The bar.
pub fn view(s: &State, look: Look, layer: &mut Layer) -> El {
    let attach = IconButton::new("composer/attach", &icons::ATTACHMENT_01, "Attach files")
        .size(IconSide::S28)
        .on_press(|_: &mut State, tx: &mut Tx| {
            crate::platform::dialogs::attach_files(tx, |s, paths, _| s.composer_attach(paths));
        })
        .build(look);
    row()
        .key("composer/bar")
        .w_full()
        .items_center()
        .gap(4.0)
        .child(attach)
        .child(picker::view(s, look, model_chip(s, look), layer))
        .child(permission_chip(s, look, layer))
        .child(el().grow(1.0))
        .children(context::view(s, look, layer))
        .child(send_button(s, look))
}
