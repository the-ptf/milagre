//! `Toast`: up to three ink cards stacked at the window's bottom, each with a 2px line that runs out as it
//! does: 3 seconds plain, 6 with a button, 8 for an error. Timers run on Rune's clock: [`Toasts::push`] asks to
//! wake when the toast is due and the app's `poll` calls [`Toasts::tick`].

use std::rc::Rc;

use rune::{Edge, El, Icon, Spring, SpringPair, Transition, Tx, col, el, row, text};

use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::elevation::{shadow_overlay, with_shadows};
use crate::theme::metrics::{CONTROL_SM, RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, SEMIBOLD, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::motion::{SWAP, spring};

/// What a toast says.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ToastKind {
    #[default]
    Plain,
    /// It offers a button.
    Action,
    Error,
}

impl ToastKind {
    /// How long it stays, in seconds.
    pub fn lifetime(self) -> f64 {
        match self {
            ToastKind::Plain => 3.0,
            ToastKind::Action => 6.0,
            ToastKind::Error => 8.0,
        }
    }
}

/// One toast.
#[derive(Clone, Debug)]
pub struct Toast {
    pub id: u64,
    pub kind: ToastKind,
    pub icon: Option<&'static Icon>,
    pub title: String,
    pub detail: Option<String>,
    pub action: Option<String>,
    /// When it goes, on the window's clock.
    pub due: f64,
}

/// A new toast's content; its kind follows from it.
#[derive(Clone, Debug, Default)]
pub struct ToastSpec {
    pub icon: Option<&'static Icon>,
    pub title: String,
    pub detail: Option<String>,
    pub action: Option<String>,
    pub error: bool,
}

/// The window's toasts, oldest first.
#[derive(Clone, Debug, Default)]
pub struct Toasts {
    items: Vec<Toast>,
    next: u64,
}

impl Toasts {
    /// The most that show at once; a fourth pushes out the oldest.
    pub const MAX: usize = 3;

    pub fn items(&self) -> &[Toast] {
        &self.items
    }

    /// Shows `spec` from `now` on the window's clock; returns its id.
    pub fn push_at(&mut self, spec: ToastSpec, now: f64) -> u64 {
        let kind = if spec.error {
            ToastKind::Error
        } else if spec.action.is_some() {
            ToastKind::Action
        } else {
            ToastKind::Plain
        };
        self.next += 1;
        let id = self.next;
        self.items.push(Toast {
            id,
            kind,
            icon: spec.icon,
            title: spec.title,
            detail: spec.detail,
            action: spec.action,
            due: now + kind.lifetime(),
        });
        if self.items.len() > Self::MAX {
            self.items.remove(0);
        }
        id
    }

    /// Shows `spec` now and wakes the app when it is due.
    pub fn push(&mut self, spec: ToastSpec, tx: &mut Tx) -> u64 {
        let id = self.push_at(spec, tx.clock());
        self.wake(tx);
        id
    }

    pub fn dismiss(&mut self, id: u64) {
        self.items.retain(|t| t.id != id);
    }

    /// Drops the toasts due by `clock` and asks to wake for the next; true when one went.
    pub fn tick(&mut self, clock: f64, tx: &mut Tx) -> bool {
        let before = self.items.len();
        self.items.retain(|t| t.due > clock);
        self.wake(tx);
        self.items.len() != before
    }

    fn wake(&self, tx: &mut Tx) {
        if let Some(due) = self.items.iter().map(|t| t.due).reduce(f64::min) {
            tx.wake_at(due);
        }
    }
}

type Hear<S> = Rc<dyn Fn(&mut S, u64, &mut Tx)>;

fn lead(look: Look, toast: &Toast) -> Option<El> {
    let t = look.t;
    let slot = el().size(20.0, 20.0).center().a11y_hidden();
    if toast.kind == ToastKind::Error {
        let mark = row()
            .size(16.0, 16.0)
            .radius(8.0)
            .fill(t.red)
            .center()
            .child(text("!").font(look.ui(weight(TEXT_11, SEMIBOLD))).color(t.on_red));
        return Some(slot.child(mark));
    }
    toast.icon.map(|icon| slot.child(icons::glyph(icon, IconSize::S16, t.on_ink.alpha(0.75))))
}

fn card<S: 'static>(look: Look, toast: &Toast, act: &Hear<S>, close: &Hear<S>) -> El {
    let t = look.t;
    let id = toast.id;
    let words = col()
        .grow(1.0)
        .min_w(0.0)
        .py(13.0)
        .child(text(toast.title.clone()).font(look.ui(TEXT_13)).color(t.on_ink))
        .children(toast.detail.clone().map(|d| text(d).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.on_ink.alpha(0.7))));
    let button = toast.action.clone().map(|label| {
        let act = act.clone();
        row()
            .key(format!("toast/{id}/action"))
            .role("button")
            .label(label.clone())
            .focusable(true)
            .h(CONTROL_SM)
            .px(10.0)
            .center()
            .radius(RADIUS_CONTROL)
            .fill(t.on_ink.alpha(0.14))
            .hover(t.on_ink.alpha(0.08))
            .child(text(label).font(look.ui(TEXT_12)).color(t.on_ink))
            .on_press_tx(move |s: &mut S, tx: &mut Tx| act(s, id, tx))
    });
    let close = close.clone();
    let dismiss = row()
        .key(format!("toast/{id}/close"))
        .role("button")
        .label("Dismiss")
        .focusable(true)
        .size(CONTROL_SM, CONTROL_SM)
        .center()
        .radius(RADIUS_CONTROL)
        .hover(t.on_ink.alpha(0.1))
        .child(icons::glyph(&icons::CANCEL_01, IconSize::S14, t.on_ink.alpha(0.7)))
        .on_press_tx(move |s: &mut S, tx: &mut Tx| close(s, id, tx));
    let life = toast.kind.lifetime() as f32;
    let timer = el()
        .key(format!("toast/{id}/timer"))
        .pin(Some(0.0), None, Some(0.0), Some(0.0))
        .h(2.0)
        .fill(t.on_ink.alpha(0.3))
        .a11y_hidden()
        .child(
            el().key(format!("toast/{id}/spent"))
                .w_full()
                .h_full()
                .fill(t.ink)
                .transition(Transition::move_edge(Edge::Trailing).springs(SpringPair::new(Spring::new(life, 0.0), Spring::NONE))),
        );
    let body = row()
        .key(format!("toast/{id}"))
        .role("status")
        .label(toast.title.clone())
        .w(360.0)
        .min_h(44.0)
        .pl(12.0)
        .pr(8.0)
        .gap(10.0)
        .center_y()
        .radius(RADIUS_CARD)
        .fill(t.ink)
        .clip_rounded(RADIUS_CARD)
        .children(lead(look, toast))
        .child(words)
        .children(button)
        .child(dismiss)
        .child(timer)
        .transition(Transition::move_edge(Edge::Bottom).combined(Transition::opacity()))
        .token_motion(spring(SWAP, look.ap.motion));
    with_shadows(body, shadow_overlay(t))
}

/// The toast stack for the overlay layer: `act` hears a toast's button, `close` its Dismiss.
pub fn region<S: 'static>(
    look: Look,
    toasts: &Toasts,
    act: impl Fn(&mut S, u64, &mut Tx) + 'static,
    close: impl Fn(&mut S, u64, &mut Tx) + 'static,
) -> El {
    let act: Hear<S> = Rc::new(act);
    let close: Hear<S> = Rc::new(close);
    col()
        .key("toasts")
        .absolute(0.0, 0.0)
        .w_full()
        .h_full()
        .justify_end()
        .items_center()
        .pb(16.0)
        .gap(8.0)
        .children(toasts.items().iter().map(|toast| card(look, toast, &act, &close)))
}
