//! Settings › Church › Angelo (`settings/OrchestratorSettings.tsx`).

use rune::{El, col, row, text};

use super::nav::Section;
use super::rows::{note, page_title};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::typography::{REGULAR, TEXT_13, weight};
use crate::ui::overlay::Layer;

/// What the page shows, read when it opens.
#[derive(Clone, Debug, Default)]
pub struct Model {}

/// Reads the page's data into the window's settings.
pub fn load(s: &mut State) {
    s.settings.pages.angelo = Model::default();
}

fn back(look: Look) -> El {
    let t = look.t;
    row()
        .key("settings/church-back")
        .role("button")
        .label("Church")
        .focusable(true)
        .gap(4.0)
        .center_y()
        .mb(8.0)
        .child(icons::glyph(&icons::ARROW_LEFT_01, IconSize::S16, t.ink3))
        .child(text("Church").font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2))
        .on_press(|s: &mut State| s.settings.angelo = false)
}

pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    let _ = (s, layer);
    col()
        .w_full()
        .child(back(look))
        .child(page_title(look, "Angelo"))
        .child(note(look, "Angelo's settings are not in this window yet.").mt(8.0))
}

/// The page as its snapshot scene shows it.
pub fn scene(s: &mut State) {
    s.open_settings(Some(Section::Experimental));
    s.settings.query.focused = false;
    s.settings_open_angelo();
}
