//! `Popover`: a raised surface anchored to its trigger. Not modal: an outside press lands on a scrim that closes
//! it, Escape closes it from anywhere and hands focus back to the trigger, and the trigger toggles it.

use rune::{El, HasPopup, Tx, row};
use rune_kit::{Placement, popover, scrim_tx};

use super::{Access, Layer, MENU_MAX_HEIGHT, Spot, overlay_kit, raised};
use crate::theme::Look;

/// The space between a trigger and its surface.
pub const GAP: f32 = 4.0;

/// The trigger's key inside a popover keyed `key`; focus returns there.
pub fn trigger_key(key: &str) -> String {
    format!("{key}-trigger")
}

/// `trigger` opening `content` below it.
pub fn popover<S: 'static>(look: Look, spot: Spot, trigger: El, content: El, access: Access<S>, layer: &mut Layer) -> El {
    let Spot { key, label, open } = spot;
    let anchor = trigger_key(key);
    let toggle = key.to_owned();
    let trigger = row().key(anchor.clone()).child(
        trigger
            .expanded(open)
            .has_popup(HasPopup::Dialog)
            .controls(format!("{key}-content"))
            .focusable(true)
            .on_press_tx(move |s: &mut S, _: &mut Tx| access(s).toggle(&toggle)),
    );
    if !open {
        return trigger;
    }
    layer.push(scrim_tx(format!("{key}-scrim"), move |s: &mut S, _: &mut Tx| access(s).close()));
    let surface = raised(look, content)
        .key(format!("{key}-content"))
        .role("dialog")
        .label(label)
        .max_h(MENU_MAX_HEIGHT)
        .on_escape(move |s: &mut S, _: &mut Tx| access(s).close())
        .focus_return(anchor.clone());
    layer.push(popover::anchored(&overlay_kit(look), surface, &anchor, Placement::BottomStart, GAP));
    trigger
}

/// A hover card: `card` beside `trigger` while the pointer rests on either. `hover` hears the pointer coming and
/// going; the view keeps whether it is open.
pub fn hover_card<S: 'static>(
    look: Look,
    spot: Spot,
    trigger: El,
    card: El,
    hover: impl Fn(&mut S, bool) + 'static,
    layer: &mut Layer,
) -> El {
    let hover = std::rc::Rc::new(hover);
    let over_trigger = hover.clone();
    let trigger = trigger.on_hover_change(move |s: &mut S, on: bool, _: &mut Tx| over_trigger(s, on));
    rune_kit::HoverCard::new(spot.key)
        .label(spot.label)
        .trigger(trigger)
        .child(card)
        .open(spot.open)
        .placement(Placement::BottomStart)
        .min_width(240.0)
        .max_width(320.0)
        .surface_fill(look.t.surface)
        .on_hover(move |s: &mut S, on: bool| hover(s, on))
        .build(&overlay_kit(look), layer)
        .w_fit()
}
