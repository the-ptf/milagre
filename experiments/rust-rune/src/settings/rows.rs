//! The parts every page is built of (`SettingsGroup.tsx`, `settings-parts.tsx`): a page title, a group (a label over
//! a card of divided rows), a row (label and description left, its control right), a checkbox row, choice cards and
//! a select. A row keyed by its title is what a search hit scrolls to and lights.

use std::rc::Rc;

use rune::{El, Tx, col, el, row, text};
use rune_kit::{Menu, MenuItem};

use super::previews::{self, Preview};
use super::search::fold;
use super::store::SettingsStore;
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::settings::styles::Styled;
use crate::theme::Look;
use crate::theme::elevation::{shadow_btn, with_shadows};
use crate::theme::metrics::{CONTROL_MD, RADIUS_CARD, RADIUS_CHIP, RADIUS_CONTROL, ROW_TWO_LINE};
use crate::theme::typography::{MEDIUM, SEMIBOLD, TEXT_12, TEXT_13, TEXT_22, weight};
use crate::ui::button::{Button, DISABLED_OPACITY, Size, Variant};
use crate::ui::choice::{self, Check};
use crate::ui::overlay::Layer;
use crate::ui::overlay::Spot;
use crate::ui::overlay::menu::menu;

/// A card's 1 px border, which takes room inside it in main (`box-sizing: border-box`) and only paints in Rune.
const BORDER: f32 = 1.0;

/// The row or group a title names, for search to scroll to.
pub fn row_key(title: &str) -> String {
    let slug: String = fold(title).chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    format!("settings/row/{}", slug.trim_matches('-'))
}

/// Whether search lit the row `title` and its light is still on.
pub fn lit(s: &State, title: &str) -> bool {
    s.settings.found && s.settings.highlight.as_deref() == Some(title)
}

/// Search's light on `e`, the row `title` names (`settings-found`): `accent` at 24% with a 4px ring of it, on for
/// [`super::FOUND_FOR`] and gone at once after.
pub fn light(s: &State, title: &str, e: El) -> El {
    if !lit(s, title) {
        return e;
    }
    let glow = crate::theme::Look::new(*s.ap, s.drawn_dark.get()).t.accent.alpha(0.24);
    e.fill(glow).box_shadow(rune::Shadow { spread: 4.0, color: glow, ..rune::Shadow::default() })
}

/// The title's `text-22` semibold words, a heading of level 1.
pub fn title_text(look: Look, title: &str) -> El {
    text(title).font(look.ui(weight(TEXT_22, SEMIBOLD))).color(look.t.ink).role("heading").level(1)
}

/// The shared `SettingsTitle`: `heading`, with a leading `back` control on a sub-page and an `action` at the right
/// edge. `wide` keeps the action 48 in from the panel's right edge; `wrap` lets it drop below a narrow title.
pub fn settings_title(heading: El, back: Option<El>, action: Option<El>, wide: bool, wrap: bool) -> El {
    let lead = match back {
        Some(back) => row().min_w(0.0).gap(12.0).center_y().child(back).child(heading),
        None => row().min_w(0.0).center_y().child(heading),
    };
    let bar = row().key("settings/title").w_full().min_h(32.0).gap(16.0).center_y().justify_between().child(lead).children(action);
    let bar = if wrap { bar.flex_wrap() } else { bar };
    if wide { bar.pr(48.0) } else { bar }
}

/// The page's title: [`settings_title`] on its own.
pub fn page_title(look: Look, title: &str) -> El {
    settings_title(title_text(look, title), None, None, false, false)
}

/// A muted paragraph under a title or a group.
pub fn note(look: Look, words: &str) -> El {
    text(words).hint12(look).w_full().wrap()
}

fn label(look: Look, s: &State, title: &str) -> El {
    let t = look.t;
    let e =
        text(title).key(row_key(title)).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink3).radius(RADIUS_CHIP).role("heading").level(2);
    light(s, title, e)
}

/// A titled group: its label, then `rows` in one bordered card divided by lines, then an optional footer.
pub fn group(look: Look, s: &State, title: Option<&str>, footer: Option<&str>, rows: Vec<El>) -> El {
    group_with(look, s, title, None, footer, rows)
}

/// [`group`] with a control at the label's right edge (`Group`'s `action`).
pub fn group_with(look: Look, s: &State, title: Option<&str>, action: Option<El>, footer: Option<&str>, rows: Vec<El>) -> El {
    let head = (title.is_some() || action.is_some()).then(|| {
        row().mb(8.0).px(4.0).gap(16.0).center_y().justify_between().children(title.map(|title| label(look, s, title))).children(action)
    });
    col().mt(24.0).w_full().children(head).child(list(look, rows)).children(footer.map(|f| note(look, f).px(4.0).mt(8.0)))
}

/// `divide-y divide-line rounded-card border border-line bg-surface`: `rows` in one card.
pub fn list(look: Look, rows: Vec<El>) -> El {
    let t = look.t;
    let mut card = col().w_full().padding(BORDER).radius(RADIUS_CARD).border(BORDER, t.line).fill(t.surface).clip_rounded(RADIUS_CARD);
    for (i, r) in rows.into_iter().enumerate() {
        if i > 0 {
            card = card.child(el().h(1.0).w_full().fill(t.line));
        }
        card = card.child(r);
    }
    card
}

/// A group of choice cards under a label.
pub fn choice_group(look: Look, s: &State, title: &str, cards: El) -> El {
    col().mt(24.0).w_full().child(row().mb(8.0).px(4.0).child(label(look, s, title))).child(cards)
}

/// A row: its label and description on the left, `control` on the right.
pub fn setting(look: Look, s: &State, title: &str, description: Option<&str>, control: El) -> El {
    let head = text(title).medium13(look).w_full().wrap();
    let r = setting_with(look, title, head, description, control);
    light(s, title, if let Some(d) = description { r.description(d) } else { r })
}

/// [`setting`] with an accent dot after its title (`UpdateLabel`).
pub fn setting_dot(look: Look, s: &State, title: &str, description: Option<&str>, control: El) -> El {
    let t = look.t;
    let head =
        row().gap(8.0).center_y().child(text(title).medium13(look)).child(el().size(6.0, 6.0).radius(3.0).fill(t.accent).a11y_hidden());
    light(s, title, setting_with(look, title, head, description, control))
}

/// [`setting`] spaced as a row that opens a block under it (`NotificationScheduleSetting`): `px-4 py-3`, the
/// description `mt-1` under the title and `gap-3` to the control.
pub fn setting_spaced(look: Look, s: &State, title: &str, description: &str, control: El) -> El {
    let words = col()
        .grow(1.0)
        .min_w(0.0)
        .gap(4.0)
        .child(text(title).medium13(look).w_full().wrap())
        .child(text(description).hint12(look).w_full().wrap());
    let r = row().key(row_key(title)).role("group").label(title).description(description).w_full().px(16.0).py(12.0).gap(12.0).center_y();
    light(s, title, r.child(words).child(control))
}

fn setting_with(look: Look, title: &str, head: El, description: Option<&str>, control: El) -> El {
    let words = col().grow(1.0).min_w(0.0).gap(2.0).child(head).children(description.map(|d| text(d).hint12(look).w_full().wrap()));
    row()
        .key(row_key(title))
        .role("group")
        .label(title)
        .min_h(ROW_TWO_LINE)
        .w_full()
        .px(16.0)
        .py(8.0)
        .gap(24.0)
        .center_y()
        .child(words)
        .child(control)
}

/// The 16px box of a checkbox, ticked when `on`.
pub fn check_box(look: Look, on: bool) -> El {
    choice::check_box(look, Check::from(on), false)
}

/// [`check_box`] as a disabled `Checkbox` draws it, faded to [`DISABLED_OPACITY`].
pub fn check_box_when(look: Look, on: bool, enabled: bool) -> El {
    let b = check_box(look, on);
    if enabled { b } else { b.layer_opacity(DISABLED_OPACITY) }
}

/// A row whose control is a checkbox; a press anywhere on the row toggles it.
pub fn check(look: Look, s: &State, title: &str, description: Option<&str>, on: bool, toggle: impl Fn(&mut State, bool) + 'static) -> El {
    check_when(look, s, title, description, on, true, toggle)
}

/// [`check`] that can be disabled (`SettingCheckbox`'s `disabled`): its box fades and the row takes no press or focus.
pub fn check_when(
    look: Look,
    s: &State,
    title: &str,
    description: Option<&str>,
    on: bool,
    enabled: bool,
    toggle: impl Fn(&mut State, bool) + 'static,
) -> El {
    let t = look.t;
    let control = el().key(format!("{}/box", row_key(title))).child(check_box(look, on));
    let control = if enabled { control } else { control.layer_opacity(DISABLED_OPACITY) };
    let row = setting(look, s, title, description, control).role("checkbox").checked(on).no_window_drag();
    if !enabled {
        return row.disabled(true);
    }
    row.focusable(true).hover(t.hover).on_press(move |s: &mut State| toggle(s, !on))
}

/// A checkbox row over a store flag: its title, its description, and how it reads and writes the flag.
pub struct Flag {
    pub title: &'static str,
    pub hint: &'static str,
    pub get: fn(&SettingsStore) -> bool,
    pub set: fn(&mut SettingsStore, bool),
}

/// The [`Flag`] titled `title` over the store field `field`.
macro_rules! store_flag {
    ($title:expr, $hint:expr, $field:ident) => {
        $crate::settings::rows::Flag { title: $title, hint: $hint, get: |store| store.$field, set: |store, on| store.$field = on }
    };
}
pub(crate) use store_flag;

/// The checkbox row of `flag`; a press saves it.
pub fn flag(look: Look, s: &State, flag: &Flag) -> El {
    let set = flag.set;
    check(look, s, flag.title, Some(flag.hint), (flag.get)(&s.settings.store), move |s, on| s.settings_change(|store| set(store, on)))
}

/// The checkbox rows of `flags`.
pub fn flags(look: Look, s: &State, flags: &[Flag]) -> Vec<El> {
    flags.iter().map(|f| flag(look, s, f)).collect()
}

/// One choice card: `label` and `description`, chosen when `on`.
pub struct Card<'a> {
    pub id: &'a str,
    pub label: &'a str,
    pub description: &'a str,
    pub preview: Preview,
}

type Pick = Rc<dyn Fn(&mut State, &str)>;
type Chosen = Rc<dyn Fn(&mut State, usize, &mut Tx)>;

/// Choice cards in two columns (`ChoiceCards`): one picked out of a few, each a radio with its description.
pub fn cards(
    look: Look,
    s: &State,
    key: &str,
    label: &str,
    choices: &[Card],
    selected: &str,
    pick: impl Fn(&mut State, &str) + 'static,
) -> El {
    let t = look.t;
    let pick: Pick = Rc::new(pick);
    let mut grid = col().key(key).role("radiogroup").label(label).focus_group().gap(12.0).w_full();
    for pair in choices.chunks(2) {
        let mut line = row().gap(12.0).w_full().items_stretch();
        for card in pair {
            let on = card.id == selected;
            let id = card.id.to_string();
            let pick = pick.clone();
            let mut c = col()
                .key(row_key(card.label))
                .role("radio")
                .label(card.label)
                .description(card.description)
                .checked(on)
                .focusable(true)
                .grow(1.0)
                .w(0.0)
                .min_w(0.0)
                .px(16.0 + BORDER)
                .py(12.0 + BORDER)
                .gap(8.0)
                .radius(RADIUS_CARD)
                .border(BORDER, if on { t.ink } else { t.line })
                .fill(t.surface)
                .no_window_drag()
                .child(previews::frame(look, card.preview))
                .child(
                    row()
                        .gap(8.0)
                        .center_y()
                        .child(choice::check_box(look, Check::from(on), true))
                        .child(text(card.label).strong13(look).min_w(0.0).truncate()),
                )
                .child(text(card.description).meta12(look).w_full().wrap())
                .on_press(move |s: &mut State| pick(s, &id));
            if lit(s, card.label) {
                c = light(s, card.label, c);
            } else {
                c = c.hover(t.hover);
            }
            line = line.child(c);
        }
        if pair.len() == 1 {
            line = line.child(el().grow(1.0).w(0.0));
        }
        grid = grid.child(line);
    }
    grid
}

/// The open menus and popovers of the Settings window.
pub fn surfaces(s: &mut State) -> &mut crate::ui::overlay::Surfaces {
    &mut s.settings.surfaces
}

/// A small secondary button (`Button variant="secondary" size="sm"`).
pub fn secondary(key: impl Into<String>, label: impl Into<String>) -> Button {
    Button::new(key, label).variant(Variant::Secondary).size(Size::Sm)
}

/// A select of `options`, `selected` ticked, opening in the settings layer with a 240-wide panel.
#[allow(clippy::too_many_arguments)]
pub fn select(
    look: Look,
    s: &State,
    key: &str,
    label: &str,
    options: &[&str],
    selected: usize,
    layer: &mut Layer,
    on_select: impl Fn(&mut State, usize, &mut Tx) + 'static,
) -> El {
    select_w(look, s, key, label, options, selected, SELECT_WIDTH, layer, on_select)
}

/// The select panel's default width (`Select`'s `width`).
pub const SELECT_WIDTH: f32 = 240.0;

/// One choice in a select: its label, a muted note after it ("default"), the group it sits under and a lead glyph.
#[derive(Default)]
pub struct Opt {
    pub label: String,
    pub description: Option<String>,
    pub group: Option<&'static str>,
    pub lead: Option<El>,
    pub disabled: bool,
    /// Shown after the label in the trigger only, behind a dot (the default model's effort).
    pub suffix: Option<String>,
}

impl Opt {
    pub fn new(label: impl Into<String>) -> Opt {
        Opt { label: label.into(), ..Opt::default() }
    }
}

/// [`select`] with a `width`-wide panel; the trigger (`Select`'s field variant) fits its label.
#[allow(clippy::too_many_arguments)]
pub fn select_w(
    look: Look,
    s: &State,
    key: &str,
    label: &str,
    options: &[&str],
    selected: usize,
    width: f32,
    layer: &mut Layer,
    on_select: impl Fn(&mut State, usize, &mut Tx) + 'static,
) -> El {
    let opts = options.iter().map(|o| Opt::new(*o)).collect();
    select_opts(look, s, key, label, opts, selected, width, layer, on_select)
}

/// [`select_w`] over [`Opt`]s.
#[allow(clippy::too_many_arguments)]
pub fn select_opts(
    look: Look,
    s: &State,
    key: &str,
    label: &str,
    options: Vec<Opt>,
    selected: usize,
    width: f32,
    layer: &mut Layer,
    on_select: impl Fn(&mut State, usize, &mut Tx) + 'static,
) -> El {
    let t = look.t;
    let value = options.get(selected).map(|o| o.label.clone()).unwrap_or_default();
    let suffix = options.get(selected).and_then(|o| o.suffix.clone());
    let trigger = move |open: bool| {
        let trigger = row()
            .key(format!("{key}-value"))
            .role("button")
            .label(match &suffix {
                Some(suffix) => format!("{label}: {value} \u{b7} {suffix}"),
                None => format!("{label}: {value}"),
            })
            .focusable(true)
            .h(CONTROL_MD)
            .pl(12.0)
            .pr(8.0)
            .gap(8.0)
            .center_y()
            .radius(RADIUS_CONTROL)
            .no_window_drag()
            .child(
                row()
                    .min_w(0.0)
                    .gap(4.0)
                    .items_center()
                    .child(text(value).medium13(look).min_w(0.0).truncate())
                    .children(suffix.as_ref().map(|_| text("\u{b7}").medium13(look).color(t.ink3)))
                    .children(suffix.map(|suffix| text(suffix).medium13(look).nowrap())),
            )
            .child(icons::glyph(&icons::ARROW_DOWN_01, IconSize::S14, t.ink3));
        let trigger = if open { trigger.fill(t.hover2) } else { trigger.fill(t.surface).hover(t.hover) };
        with_shadows(trigger, shadow_btn(t))
    };
    select_menu(look, s, key, label, options, selected, width, layer, trigger, on_select)
}

/// The menu of a select over [`Opt`]s under the El `trigger` draws (given whether the menu is open); a disabled option
/// shows but picks nothing.
#[allow(clippy::too_many_arguments)]
pub fn select_menu(
    look: Look,
    s: &State,
    key: &str,
    label: &str,
    options: Vec<Opt>,
    selected: usize,
    width: f32,
    layer: &mut Layer,
    trigger: impl FnOnce(bool) -> El,
    on_select: impl Fn(&mut State, usize, &mut Tx) + 'static,
) -> El {
    let spot = Spot::of(&s.settings.surfaces, key, label);
    let trigger = trigger(spot.open);
    let on_select: Chosen = Rc::new(on_select);
    let rows = |mut m: Menu| {
        m = m.min_width(width);
        let mut group = None;
        for (i, option) in options.into_iter().enumerate() {
            if option.group.is_some() && option.group != group {
                if group.is_some() {
                    m = m.separator();
                }
                m = m.group_label(option.group.unwrap_or_default());
            }
            group = option.group;
            let pick = on_select.clone();
            let mut item = MenuItem::new(option.label).key(format!("{key}/{i}")).checked(i == selected);
            if let Some(description) = option.description {
                item = item.description(description);
            }
            if let Some(lead) = option.lead {
                item = item.lead(lead);
            }
            let disabled = option.disabled;
            m = m.item(item.on_select_tx(move |s: &mut State, tx: &mut Tx| {
                s.settings.surfaces.close();
                if !disabled {
                    pick(s, i, tx);
                }
            }));
        }
        m
    };
    menu(look, spot, trigger, rows, surfaces, layer)
}

/// A secondary text in a row's control spot.
pub fn value(look: Look, words: &str) -> El {
    text(words).font(look.ui(TEXT_13)).color(look.t.ink2).nowrap()
}

/// A day or option toggle: ink when on.
pub fn toggle_pill(look: Look, key: String, label: &str, on: bool, disabled: bool, press: impl Fn(&mut State) + 'static) -> El {
    let t = look.t;
    let mut b = row()
        .key(key)
        .role("button")
        .label(label)
        .checked(on)
        .focusable(!disabled)
        .h(32.0)
        .px(12.0)
        .center()
        .radius(RADIUS_CONTROL)
        .no_window_drag()
        .child(text(label).font(look.ui(weight(TEXT_12, MEDIUM))).color(if on { t.on_ink } else { t.ink2 }));
    b = if on { b.fill(t.ink).border(1.0, t.ink) } else { b.border(1.0, t.line).hover(t.hover) };
    if disabled { b.layer_opacity(DISABLED_OPACITY).disabled(true) } else { b.on_press(press) }
}
