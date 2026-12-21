//! The canvas's snapshot scenes, on the fixture at its own time with the dashes still.

use crate::app::State;
use crate::data::canvas_fixture::{CHECKOUT, NEGOTIATION_LINK, PAIRING, SHARED_LINK};
use crate::logic::canvas::CanvasFilter;

pub fn pin(s: &mut State) {
    s.canvas.clock = Some(crate::data::fixture::NOW);
    s.open_canvas();
    s.timers.cancel("canvas/flow");
}

pub fn canvas(s: &mut State) {
    pin(s);
}

pub fn selected(s: &mut State) {
    pin(s);
    s.canvas_select(Some(NEGOTIATION_LINK.to_owned()));
}

pub fn chat_mode(s: &mut State) {
    pin(s);
    s.canvas_select(Some(SHARED_LINK.to_owned()));
    s.canvas_open_mode();
}

pub fn needs_you(s: &mut State) {
    pin(s);
    s.canvas_filter(CanvasFilter::NeedsYou);
}

pub fn zoomed(s: &mut State) {
    pin(s);
    s.canvas_zoom_reset();
    s.canvas_zoom_by(1.2);
}

/// The Pairing Link's workspace, on its shared conversation.
pub fn link(s: &mut State) {
    s.open_link_workspace(PAIRING, Some(1));
}

/// A new Chat in the Pairing Link: no Chat picked, so the composer starts one.
pub fn link_new_chat(s: &mut State) {
    s.open_link_workspace(PAIRING, Some(1));
    s.link_pick(None);
}

/// The Checkout Link's workspace with Changes open: each member Project's files.
pub fn link_changes(s: &mut State) {
    s.open_link_workspace(CHECKOUT, Some(1));
    s.open_dock(crate::workspace::dock::PanelKind::Changes);
}

/// The Checkout Link's canvas: only its Projects, and its dashed membership line.
pub fn link_canvas(s: &mut State) {
    s.open_link_workspace(CHECKOUT, Some(1));
    pin(s);
}
