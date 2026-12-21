//! The bar under the prompt (`PromptComposer.tsx`'s grid, `grid-cols-[28px_1fr_max-content_auto] gap-x-1`): the
//! paperclip on the left; on the right the model chip (the provider's mark, the model, "· effort" and a flash for fast
//! mode) that opens the picker, then the context capsule and the send button that turns into Stop while a turn runs
//! with nothing to send. The permission mode is in the picker's footer, not here.

use rune::{El, Tx, el, row, text};

use super::{SendAction, SendState, catalog, context, dictation, picker};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::logic::copy::model_copy::{PermissionMode as Mode, effort_copy};
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CONTROL;
use crate::theme::typography::{MEDIUM, TEXT_12, weight};
use crate::ui::button::DISABLED_OPACITY;
use crate::ui::overlay::Layer;
use crate::workspace::chat::transcript::question;

/// `size-7`: the paperclip, the chip's height and the send button.
pub const SEND_BUTTON: f32 = 28.0;
const STOP_SQUARE: f32 = 10.0;
/// The model name's `max-w-28`.
const NAME_MAX: f32 = 112.0;

/// The model chip's key and the picker's surface key.
pub const MODEL_CHIP: &str = "composer/model";

/// The permission mode as the copy tables name it.
pub fn mode(permission: crate::data::PermissionMode) -> Mode {
    match permission {
        crate::data::PermissionMode::Ask => Mode::Ask,
        crate::data::PermissionMode::Auto => Mode::Auto,
        crate::data::PermissionMode::Full => Mode::Full,
    }
}

/// The chip's effort word: "Ultra" with Ultracode on, else the effort's name.
pub fn effort_label(s: &State) -> Option<String> {
    let c = &s.composer;
    let model = c.model_option();
    if model.ultracode && c.ultracode { Some("Ultra".into()) } else { c.effort.map(|effort| effort_copy(effort).name) }
}

/// The chip's words: "Opus 5.5 · High".
pub fn model_label(s: &State) -> String {
    let name = s.composer.model_option().name;
    match effort_label(s) {
        Some(effort) => format!("{name} \u{b7} {effort}"),
        None => name.to_owned(),
    }
}

/// The chip's `title`: the model, the effort, "Fast mode" and the permission, joined by " · ".
fn model_title(s: &State) -> String {
    let c = &s.composer;
    let model = c.model_option();
    let fast = (model.fast_mode && c.fast).then_some("Fast mode");
    let effort = effort_label(s);
    [Some(model.name), effort.as_deref(), fast, Some(mode(c.permission).label())].into_iter().flatten().collect::<Vec<_>>().join(" \u{b7} ")
}

/// The model chip: `h-7 gap-1 rounded-control px-1.5 text-12 font-medium text-ink-2`, ink on hover.
pub fn model_chip(s: &State, look: Look) -> El {
    let t = look.t;
    let c = &s.composer;
    let model = c.model_option();
    let orchestrating = (model.ultracode && c.ultracode) || c.effort == Some("ultra");
    let font = look.ui(weight(TEXT_12, MEDIUM));
    let ink = |el: El| el.group_color(t.ink);
    let effort = effort_label(s).map(|effort| {
        row().gap(4.0).items_center().child(text("\u{b7}").font(font).color(t.ink3)).child(if orchestrating {
            text(effort).font(font).color(t.purple_ink)
        } else {
            ink(text(effort).font(font).color(t.ink2))
        })
    });
    let chip = row()
        .key(format!("{MODEL_CHIP}-chip"))
        .role("button")
        .label(format!("Model: {}", model_label(s)))
        .help(model_title(s))
        .h(SEND_BUTTON)
        .px(6.0)
        .gap(4.0)
        .items_center()
        .shrink()
        .radius(RADIUS_CONTROL)
        .hover_group_pointer()
        .no_window_drag()
        .on_layout_tx(super::Anchors::keep(|a| &mut a.model_chip))
        .child(catalog::logo(c.provider, 14.0, t.ink2))
        .child(ink(text(model.name).font(font).color(t.ink2).truncate().max_w(NAME_MAX)))
        .children(effort)
        .children((model.fast_mode && c.fast).then(|| rune::icon(&icons::FLASH, 13.0).color(t.orange_ink)));
    chip.hover(t.hover)
}

/// The send or stop button: `size-7 rounded-full`, `bg-ink` or `bg-purple` with Ultracode, `disabled:opacity-40`.
pub fn send_button(s: &State, look: Look) -> El {
    let t = look.t;
    let c = &s.composer;
    let state = SendState { dictating: s.dictation.dictating(), ..c.send_state() };
    let action = state.button();
    let fill = if c.model_option().ultracode && c.ultracode { t.purple } else { t.ink };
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
    button.hover_fill(fill.alpha(fill.a * 0.9)).on_press_tx(|s: &mut State, tx: &mut Tx| s.composer_send_button(tx))
}

/// The paperclip: `size-7 rounded-full text-ink-3`, `hover:bg-hover hover:text-ink`, tooltip "Attach files".
fn attach(look: Look) -> El {
    let t = look.t;
    el().key("composer/attach")
        .role("button")
        .label("Attach files")
        .help("Attach files")
        .size(SEND_BUTTON, SEND_BUTTON)
        .radius(SEND_BUTTON / 2.0)
        .center()
        .hover(t.hover)
        .hover_group_pointer()
        .no_window_drag()
        .on_press_tx(|_: &mut State, tx: &mut Tx| {
            crate::platform::dialogs::attach_files(tx, |s, paths, _| s.composer_attach(paths));
        })
        .child(icons::glyph(&icons::ATTACHMENT_01, IconSize::S16, t.ink3).group_color(t.ink))
}

/// The bar's three parts: the paperclip, the model chip and what trails it (context, microphone, send).
pub fn parts(s: &State, look: Look, layer: &mut Layer) -> [El; 3] {
    let answer = question::send_button(s, look, SEND_BUTTON);
    let asking = answer.is_some();
    [
        if asking { el().size(SEND_BUTTON, SEND_BUTTON) } else { attach(look) },
        picker::view(s, look, model_chip(s, look), layer),
        row()
            .gap(6.0)
            .items_center()
            .children(context::view(s, look, layer))
            .children(dictation::view::view(s, look, layer))
            .child(answer.unwrap_or_else(|| send_button(s, look))),
    ]
}

/// The bar.
pub fn view(s: &State, look: Look, layer: &mut Layer) -> El {
    let [attach, chip, trailing] = parts(s, look, layer);
    row().key("composer/bar").w_full().items_end().gap(4.0).child(attach).child(el().grow(1.0)).child(chip).child(trailing)
}
