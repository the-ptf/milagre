//! `PromptDisclosure`: what an agent is told, in full, behind a "See the …" button.

use rune::{El, ScrollSpec, col, row, text};

use super::thread::toggled;
use crate::app::State;
use crate::icons;
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CONTROL;
use crate::ui::button::{Button, Size, Variant};

pub(super) fn disclosure(s: &State, look: Look, key: &str, name: &str, words: &str) -> El {
    let expanded = s.angelo.expanded.contains(key);
    let toggle = key.to_owned();
    let body = expanded.then(|| {
        let area = format!("{key}/full");
        let viewport = col()
            .w_full()
            .max_h(288.0)
            .scroll(ScrollSpec::default())
            .child(text(words.to_owned()).font(look.ap.code()).color(look.t.ink2).wrap().w_full().padding(12.0));
        rune_kit::scroll_bar(&crate::theme::kit(look), &format!("{area}-area"), &area, viewport)
            .w_full()
            .radius(RADIUS_CONTROL)
            .fill(look.t.inset)
    });
    col()
        .w_full()
        .gap(4.0)
        .child(
            row().child(
                Button::new(key.to_owned(), if expanded { format!("Hide the {name}") } else { format!("See the {name}") })
                    .variant(Variant::Quiet)
                    .size(Size::Xs)
                    .icon(&icons::FILE_01)
                    .on_press(move |s: &mut State, _| toggled(s, &toggle))
                    .build(look),
            ),
        )
        .children(body)
}
