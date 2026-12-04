//! Menus on rune-kit's `Menu` in [`super::overlay_kit`]'s look: the dropdown menu, the context menu at a
//! pointer and the `Select` (a field-like trigger over a menu of checked rows). Rows close the menu before they
//! act, so a row never leaves its menu open. A row made with `.disabled(true)` fades, takes no focus and ignores a
//! press, leaving its menu open (`MenuRow`'s `disabled`).

use std::rc::Rc;

use rune::{El, Icon, PointerPress, Tx, el, row, text};
use rune_kit::{Menu, MenuItem};

use super::{Access, Layer, MENU_MIN_WIDTH, Spot, overlay_kit};
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_MD, RADIUS_CONTROL};
use crate::theme::typography::{REGULAR, TEXT_13, weight};

/// A menu row's 20px icon box with its 16px glyph in `ink-2`.
pub fn icon_box(look: Look, icon: &'static Icon) -> El {
    el().size(20.0, 20.0).center().child(icons::glyph(icon, IconSize::S16, look.t.ink2))
}

/// A row that closes its menu, then runs `f`.
pub fn action<S: 'static>(label: &str, access: Access<S>, f: impl Fn(&mut S, &mut Tx) + 'static) -> MenuItem {
    MenuItem::new(label).on_select_tx(move |s: &mut S, tx: &mut Tx| {
        access(s).close();
        f(s, tx);
    })
}

/// [`action`] with a leading icon.
pub fn icon_action<S: 'static>(
    look: Look,
    label: &str,
    icon: &'static Icon,
    access: Access<S>,
    f: impl Fn(&mut S, &mut Tx) + 'static,
) -> MenuItem {
    action(label, access, f).lead(icon_box(look, icon))
}

fn base<S: 'static>(spot: Spot, access: Access<S>) -> Menu {
    Menu::new(spot.key).label(spot.label).open(spot.open).min_width(MENU_MIN_WIDTH).on_close(move |s: &mut S| access(s).close())
}

/// A dropdown menu under `trigger`, which toggles it. `rows` fills it.
pub fn menu<S: 'static>(look: Look, spot: Spot, trigger: El, rows: impl FnOnce(Menu) -> Menu, access: Access<S>, layer: &mut Layer) -> El {
    let toggle = spot.key.to_owned();
    let trigger = trigger.focusable(true).on_press_tx(move |s: &mut S, _: &mut Tx| access(s).toggle(&toggle));
    rows(base(spot, access).trigger(trigger)).build(&overlay_kit(look), layer)
}

/// A context menu over `target`: a secondary press opens it where it landed, and it stays at that point.
pub fn context_menu<S: 'static>(
    look: Look,
    spot: Spot,
    point: Option<(f32, f32)>,
    target: El,
    rows: impl FnOnce(Menu) -> Menu,
    access: Access<S>,
    layer: &mut Layer,
) -> El {
    let key = spot.key.to_owned();
    let target = target.on_secondary_press(move |s: &mut S, p: PointerPress, _: &mut Tx| access(s).open_at(&key, p.x, p.y));
    let menu = base(spot, access).trigger(target).open(spot.open && point.is_some());
    let menu = match point {
        Some((x, y)) => menu.at(x, y),
        None => menu,
    };
    rows(menu).build(&overlay_kit(look), layer)
}

type Pick<S> = Rc<dyn Fn(&mut S, usize, &mut Tx)>;

/// A select's option, under an optional section label.
#[derive(Clone, Copy, Debug)]
pub struct Choice<'a> {
    pub group: Option<&'a str>,
    pub label: &'a str,
}

/// `Select`: a 32-high field showing the chosen label and a chevron, opening a menu with the choice ticked.
pub fn select<S: 'static>(
    look: Look,
    spot: Spot,
    choices: &[Choice],
    selected: usize,
    access: Access<S>,
    on_select: impl Fn(&mut S, usize, &mut Tx) + 'static,
    layer: &mut Layer,
) -> El {
    let t = look.t;
    let value = choices.get(selected).map_or("", |c| c.label);
    let trigger = row()
        .key(format!("{}-value", spot.key))
        .role("button")
        .label(format!("{}: {value}", spot.label))
        .focusable(true)
        .h(CONTROL_MD)
        .min_w(160.0)
        .pl(10.0)
        .pr(8.0)
        .gap(8.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .fill(t.field)
        .border(1.0, t.line_strong)
        .no_window_drag()
        .child(text(value).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink).grow(1.0).truncate())
        .child(icons::glyph(&icons::UNFOLD_MORE, IconSize::S14, t.ink3));
    let on_select: Pick<S> = Rc::new(on_select);
    let rows = |mut m: Menu| {
        let mut group = None;
        for (i, choice) in choices.iter().enumerate() {
            if choice.group.is_some() && choice.group != group {
                if group.is_some() {
                    m = m.separator();
                }
                m = m.group_label(choice.group.unwrap_or_default());
            }
            group = choice.group;
            let pick = on_select.clone();
            m = m.item(MenuItem::new(choice.label).key(format!("{}/{i}", spot.key)).checked(i == selected).on_select_tx(
                move |s: &mut S, tx: &mut Tx| {
                    access(s).close();
                    pick(s, i, tx);
                },
            ));
        }
        m
    };
    menu(look, spot, trigger, rows, access, layer)
}

/// `Select` with `variant="text"`: `value` and a chevron as plain text, no field, opening the same menu of choices.
#[allow(clippy::too_many_arguments)]
pub fn select_text<S: 'static>(
    look: Look,
    spot: Spot,
    value: El,
    choices: &[Choice],
    selected: usize,
    access: Access<S>,
    on_select: impl Fn(&mut S, usize, &mut Tx) + 'static,
    layer: &mut Layer,
) -> El {
    let t = look.t;
    let trigger = row()
        .key(format!("{}-value", spot.key))
        .role("button")
        .label(spot.label.to_owned())
        .min_w(0.0)
        .h(28.0)
        .px(6.0)
        .gap(4.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .hover(t.hover)
        .no_window_drag()
        .child(value)
        .child(icons::glyph(&icons::UNFOLD_MORE, IconSize::S14, t.ink3));
    let on_select: Pick<S> = Rc::new(on_select);
    let rows = |mut m: Menu| {
        let mut group = None;
        for (i, choice) in choices.iter().enumerate() {
            if choice.group.is_some() && choice.group != group {
                if group.is_some() {
                    m = m.separator();
                }
                m = m.group_label(choice.group.unwrap_or_default());
            }
            group = choice.group;
            let pick = on_select.clone();
            m = m.item(MenuItem::new(choice.label).key(format!("{}/{i}", spot.key)).checked(i == selected).on_select_tx(
                move |s: &mut S, tx: &mut Tx| {
                    access(s).close();
                    pick(s, i, tx);
                },
            ));
        }
        m.min_width(240.0)
    };
    menu(look, spot, trigger, rows, access, layer)
}
