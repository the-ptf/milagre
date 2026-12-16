//! `DocumentsOffer`: a Notion link pasted into the composer, offered as a Document over the pill row.

use rune::{El, Tx, row, text};

use crate::app::State;
use crate::theme::Look;
use crate::theme::elevation::{shadow_raised, with_shadows};
use crate::theme::metrics::RADIUS_CARD;
use crate::theme::typography::{REGULAR, TEXT_12, weight};
use crate::ui::button::{Button, Size, Variant};

pub const OFFER: &str = "pills/documents/offer";
pub const ATTACH: &str = "pills/documents/offer/attach";
pub const DISMISS: &str = "pills/documents/offer/dismiss";
const MAX_TEXT: f32 = 256.0;
/// The offer gives up width first, so the pills beside it keep their words.
const YIELD: f32 = 20.0;
/// Room for a clipped page name, Attach as Document and Dismiss.
const MIN_WIDTH: f32 = 250.0;

pub fn view(s: &State, look: Look) -> Option<El> {
    let offer = s.chat_column.pills.documents.offer.as_ref()?;
    let t = look.t;
    let words = offer.error.clone().unwrap_or_else(|| format!("Notion page pasted: {}", offer.url));
    let card = row()
        .key(OFFER)
        .gap(8.0)
        .px(12.0)
        .py(6.0)
        .center_y()
        .radius(RADIUS_CARD)
        .fill(t.surface)
        .role("status")
        .shrink_by(YIELD)
        .min_w(MIN_WIDTH)
        .child(text(words).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).nowrap().truncate().max_w(MAX_TEXT).shrink().min_w(0.0))
        .child(
            Button::new(ATTACH, if offer.busy { "Attaching…" } else { "Attach as Document" })
                .variant(Variant::Secondary)
                .size(Size::Xs)
                .disabled(offer.busy)
                .on_press(|s: &mut State, _: &mut Tx| s.documents_offer_attach())
                .build(look),
        )
        .child(
            Button::new(DISMISS, "Dismiss")
                .variant(Variant::Quiet)
                .size(Size::Xs)
                .on_press(|s: &mut State, _: &mut Tx| s.documents_offer_dismiss())
                .build(look),
        );
    Some(with_shadows(card, shadow_raised(t)))
}
