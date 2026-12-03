//! `Dialog` and `Sheet`: modal surfaces over a blurred `scrim`. They trap focus, close on Escape and on a press
//! outside them, and hand focus back to what opened them. A dialog sits in the window's middle at
//! `rounded-window`; a sheet runs down the window's right edge.

use std::rc::Rc;

use rune::{Edge, El, Transition, Tx, col, el, row, text};

use super::Layer;
use crate::theme::Look;
use crate::theme::elevation::{BLUR_OVERLAY, shadow_overlay, with_shadows};
use crate::theme::metrics::RADIUS_WINDOW;
use crate::theme::typography::{REGULAR, TEXT_13, TEXT_17, weight};
use crate::ui::motion::{GLIDE, SWAP, spring};

/// The tallest a dialog grows: `min(88vh, 760px)`.
pub const DIALOG_MAX_HEIGHT: f32 = 760.0;

/// What a dialog says and where its buttons go.
#[derive(Clone, Copy, Debug)]
pub struct DialogSpec<'a> {
    pub key: &'a str,
    pub title: &'a str,
    pub description: Option<&'a str>,
    pub width: f32,
    /// Actions in a bar on `inset` under a line, rather than bottom right in the padding.
    pub bar: bool,
}

type Close<S> = Rc<dyn Fn(&mut S, &mut Tx)>;

fn scrim(look: Look, key: &str) -> El {
    el().key(format!("{key}-scrim"))
        .absolute(0.0, 0.0)
        .w_full()
        .h_full()
        .fill(look.t.scrim)
        .backdrop_blur(BLUR_OVERLAY)
        .a11y_hidden()
        .transition(Transition::opacity())
        .token_motion(spring(SWAP, look.ap.motion))
}

fn header(look: Look, title: &str, description: Option<&str>) -> El {
    let t = look.t;
    col()
        .pt(20.0)
        .px(20.0)
        .child(text(title).font(look.ui(TEXT_17)).color(t.ink))
        .children(description.map(|d| text(d).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).mt(4.0).w_full().wrap()))
}

fn actions(look: Look, actions: Vec<El>, bar: bool) -> El {
    let t = look.t;
    let r = row().justify_end().gap(8.0).children(actions);
    if bar { r.px(20.0).py(12.0).fill(t.inset).border_sides([1.0, 0.0, 0.0, 0.0], t.line) } else { r.padding(20.0) }
}

fn modal<S: 'static>(surface: El, close: &Close<S>) -> El {
    let dismiss = close.clone();
    surface.modal_tx(true, move |s: &mut S, tx: &mut Tx| dismiss(s, tx))
}

/// A dialog showing `body` between its title and its `actions`; `close` hears every dismissal.
pub fn dialog<S: 'static>(
    look: Look,
    spec: DialogSpec,
    body: El,
    buttons: Vec<El>,
    close: impl Fn(&mut S, &mut Tx) + 'static,
    layer: &mut Layer,
) {
    let t = look.t;
    let close: Close<S> = Rc::new(close);
    let surface = col()
        .key(spec.key)
        .role("dialog")
        .label(spec.title)
        .w(spec.width)
        .max_h(DIALOG_MAX_HEIGHT)
        .radius(RADIUS_WINDOW)
        .fill(t.surface)
        .clip_rounded(RADIUS_WINDOW)
        .child(header(look, spec.title, spec.description))
        .child(col().px(20.0).pt(16.0).w_full().child(body))
        .child(actions(look, buttons, spec.bar))
        .transition(Transition::scale(0.96).combined(Transition::opacity()))
        .token_motion(spring(SWAP, look.ap.motion));
    let surface = modal(with_shadows(surface, shadow_overlay(t)), &close);
    layer.push(scrim(look, spec.key));
    layer.push(el().absolute(0.0, 0.0).w_full().h_full().center().child(surface));
}

/// A sheet `width` wide down the right edge, holding `body` under a title.
pub fn sheet<S: 'static>(
    look: Look,
    key: &str,
    title: &str,
    width: f32,
    body: El,
    close: impl Fn(&mut S, &mut Tx) + 'static,
    layer: &mut Layer,
) {
    let t = look.t;
    let close: Close<S> = Rc::new(close);
    let surface = col()
        .key(key)
        .role("dialog")
        .label(title)
        .w(width)
        .h_full()
        .corners([RADIUS_WINDOW, 0.0, 0.0, RADIUS_WINDOW])
        .fill(t.surface)
        .clip_corners([RADIUS_WINDOW, 0.0, 0.0, RADIUS_WINDOW])
        .child(header(look, title, None))
        .child(col().px(20.0).pt(16.0).w_full().grow(1.0).min_h(0.0).child(body))
        .transition(Transition::move_edge(Edge::Trailing))
        .token_motion(spring(GLIDE, look.ap.motion));
    let surface = modal(with_shadows(surface, shadow_overlay(t)), &close);
    layer.push(scrim(look, key));
    layer.push(row().absolute(0.0, 0.0).w_full().h_full().justify_end().child(surface));
}
