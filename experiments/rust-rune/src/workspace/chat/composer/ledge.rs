//! `ComposerLedge` (`ChatComposer.tsx`): the tinted tab tucked behind the top of the composer that carries the New
//! Chat pickers, or an open Chat's queue. `mx-4` in from the composer's sides, an `inset` fill and a `line` border
//! with no bottom edge, its top corners at the window radius like the composer's, `pt-1 pb-4.5`; the composer then
//! rides up over its foot by `-mt-3.5`.

use rune::{El, col};

use crate::theme::Look;
use crate::theme::metrics::RADIUS_WINDOW;

/// `mx-4`.
const INSET: f32 = 16.0;
const BORDER: f32 = 1.0;
/// `pt-1 pb-4.5`, inside the border.
const TOP: f32 = 4.0;
const FOOT: f32 = 18.0;
/// `pt-2`: the New Chat ledge's top, so its chips have as much room above as below (#1452).
pub const TOP_NEW_CHAT: f32 = 8.0;
/// How far the composer climbs over the ledge's foot (`-mt-3.5`).
pub const OVERLAP: f32 = 14.0;

/// The ledge holding `children`, keyed `key`. The composer after it takes `.mt(-OVERLAP)` and draws over its foot.
pub fn view(look: Look, key: &str, children: impl IntoIterator<Item = El>) -> El {
    with_top(look, key, TOP, children)
}

/// [`view`] with `top` inside the border instead of `pt-1`.
pub fn with_top(look: Look, key: &str, top: f32, children: impl IntoIterator<Item = El>) -> El {
    let t = look.t;
    col()
        .key(key.to_owned())
        .self_stretch()
        .mx(INSET)
        .pt(top + BORDER)
        .pb(FOOT)
        .px(BORDER)
        .corners([RADIUS_WINDOW, RADIUS_WINDOW, 0.0, 0.0])
        .border_sides([BORDER, BORDER, 0.0, BORDER], t.line)
        .fill(t.inset)
        .children(children)
}
