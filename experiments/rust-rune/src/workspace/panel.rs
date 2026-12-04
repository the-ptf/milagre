//! The side panel on `canvas`. Details lists the open Chat's sections; the other tabs are their packages'.

pub mod changes;
pub mod diff;
pub mod pr;

use rune::{El, ScrollSpec, col, row, text};

use super::PANEL_WIDTH;
use super::model::DetailSection;
use crate::app::{PanelTab, State};
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_14, weight};
use crate::ui::overlay::Layer;

pub const SECTION_GAP: f32 = 20.0;
pub const DETAIL_ROW: f32 = 32.0;
pub const PANEL_PAD: f32 = 16.0;
pub const PANEL_TOP: f32 = 20.0;

fn section(look: Look, section: &DetailSection) -> El {
    let t = look.t;
    let rows = section.rows.iter().map(|r| {
        row()
            .h(DETAIL_ROW)
            .gap(10.0)
            .items_center()
            .child(icons::glyph(r.icon, IconSize::S16, t.ink3))
            .child(text(r.label.clone()).font(look.ui(weight(TEXT_14, REGULAR))).color(t.ink2).truncate().shrink().grow(1.0))
            .child(text(r.value.clone()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3))
    });
    col().gap(2.0).child(text(section.title).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink3).pb(4.0)).children(rows)
}

fn placeholder(look: Look, what: &str) -> El {
    text(format!("{what} lands in its own package.")).font(look.ui(weight(TEXT_12, REGULAR))).color(look.t.ink4)
}

pub fn view(s: &State, look: Look, layer: &mut Layer) -> El {
    if s.panel_tab == PanelTab::PullRequest {
        return col().key("panel").w(PANEL_WIDTH).h_full().child(changes::panel(s, look, layer));
    }
    let body = match s.panel_tab {
        PanelTab::Details => col().gap(SECTION_GAP).children(s.model.chat.details.iter().map(|d| section(look, d))),
        PanelTab::PullRequest => col(),
        PanelTab::Designs => placeholder(look, "Designs"),
        PanelTab::Artifact => placeholder(look, "The Artifact"),
    };
    col().key("panel").w(PANEL_WIDTH).h_full().px(PANEL_PAD).pt(PANEL_TOP).scroll(ScrollSpec::default()).child(body)
}
