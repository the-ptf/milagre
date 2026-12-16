//! The editor's selects (`Select`): a field (`variant="field"`, a surface with `shadow-btn`) or a chip
//! (`variant="chip"`, a field chip with a chevron), over a menu of ticked choices, or the searchable picker panel ([`searchable`]).

use std::rc::Rc;

use rune::{El, Icon, Tx, row, text};
use rune_kit::{Menu, MenuItem};

use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::elevation::{shadow_btn, with_shadows};
use crate::theme::metrics::{CONTROL_MD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_13, weight};
use crate::ui::chip::{Chip, ChipKind};
use crate::ui::overlay::menu::menu;
use crate::ui::overlay::picker::{self, Entry};
use crate::ui::overlay::{Access, Layer, Spot};

/// One choice: its label, the note under it, the heading it sits under, a lead glyph, and whether it can be picked.
#[derive(Default)]
pub struct Opt {
    pub label: String,
    pub description: Option<String>,
    pub group: Option<String>,
    pub lead: Option<El>,
    pub disabled: bool,
}

impl Opt {
    pub fn new(label: impl Into<String>) -> Opt {
        Opt { label: label.into(), ..Opt::default() }
    }

    pub fn note(mut self, description: &str) -> Opt {
        self.description = Some(description.to_string());
        self
    }

    pub fn off(mut self, disabled: bool) -> Opt {
        self.disabled = disabled;
        self
    }
}

/// How the select's trigger looks.
#[derive(Clone, Copy)]
pub enum Trigger {
    /// The field select; `full` stretches it across its row.
    Field { full: bool, width: Option<f32> },
    /// A chip with its leading glyph.
    Chip { icon: &'static Icon, invalid: bool },
    /// A chip with no glyph (`compact`).
    Compact,
    /// `variant="text"`: the value in 13 ink with a chevron, filled only under the pointer.
    Text,
}

type Chosen = Rc<dyn Fn(&mut State, usize, &mut Tx)>;

const ACCESS: Access<State> = |s| &mut s.surfaces;

fn field_trigger(look: Look, key: &str, label: &str, value: &str, open: bool, full: bool, width: Option<f32>) -> El {
    let t = look.t;
    let mut e = row()
        .key(format!("{key}-value"))
        .role("button")
        .label(format!("{label}: {value}"))
        .h(CONTROL_MD)
        .pl(12.0)
        .pr(8.0)
        .gap(8.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .no_window_drag()
        .child(text(value.to_string()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).min_w(0.0).grow(1.0).truncate())
        .child(icons::glyph(&icons::ARROW_DOWN_01, IconSize::S14, t.ink3));
    e = if open { e.fill(t.hover2) } else { e.fill(t.surface).hover(t.hover) };
    if full {
        e = e.w_full();
    }
    if let Some(width) = width {
        e = e.w(width);
    }
    with_shadows(e, shadow_btn(t))
}

fn text_trigger(look: Look, key: &str, label: &str, value: &str, open: bool) -> El {
    let t = look.t;
    let e = row()
        .key(format!("{key}-value"))
        .role("button")
        .label(format!("{label}: {value}"))
        .h(28.0)
        .px(8.0)
        .gap(4.0)
        .center_y()
        .min_w(0.0)
        .radius(RADIUS_CONTROL)
        .no_window_drag()
        .child(text(value.to_string()).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink).min_w(0.0).truncate())
        .child(icons::glyph(&icons::ARROW_DOWN_01, IconSize::S12, t.ink3));
    if open { e.fill(t.hover2) } else { e.hover(t.hover) }
}

/// The chip a select or popover shows: a field chip with a chevron, red-edged when its fields have a problem.
pub fn chip(look: Look, key: &str, icon: &'static Icon, value: &str, open: bool, invalid: bool) -> El {
    let e = Chip::new(format!("{key}-value"), value).kind(ChipKind::Field).icon(icon).menu(open).build(look).max_w(560.0);
    if invalid { e.border(1.0, look.t.red) } else { e }
}

/// A select keyed `key`, named `label`, with `options` and `selected` ticked; `width` is its menu's.
#[allow(clippy::too_many_arguments)]
pub fn select(
    s: &State,
    look: Look,
    key: &str,
    label: &str,
    trigger: Trigger,
    options: Vec<Opt>,
    selected: usize,
    width: f32,
    on_select: impl Fn(&mut State, usize, &mut Tx) + 'static,
    layer: &mut Layer,
) -> El {
    let spot = Spot::of(&s.surfaces, key, label);
    let shown = shown(look, spot, label, trigger, &options, selected);
    let on_select: Chosen = Rc::new(on_select);
    let key_owned = key.to_string();
    let rows = move |mut m: Menu| {
        m = m.min_width(width);
        let mut group: Option<String> = None;
        for (i, option) in options.into_iter().enumerate() {
            if option.group.is_some() && option.group != group {
                if group.is_some() {
                    m = m.separator();
                }
                m = m.group_label(option.group.clone().unwrap_or_default());
            }
            group = option.group.clone();
            let mut item = MenuItem::new(option.label).key(format!("{key_owned}/{i}")).checked(i == selected);
            if let Some(description) = option.description {
                item = item.description(description);
            }
            if let Some(lead) = option.lead {
                item = item.lead(lead);
            }
            let pick = on_select.clone();
            let disabled = option.disabled;
            m = m.item(item.on_select_tx(move |s: &mut State, tx: &mut Tx| {
                s.surfaces.close();
                if !disabled {
                    pick(s, i, tx);
                }
            }));
        }
        m
    };
    stretched(menu(look, spot, shown, rows, ACCESS, layer), trigger)
}

/// [`select`] with `searchable`: its panel, `width` wide, filters the options by what is typed in its Search field.
#[allow(clippy::too_many_arguments)]
pub fn searchable(
    s: &State,
    look: Look,
    key: &str,
    label: &str,
    trigger: Trigger,
    options: Vec<Opt>,
    selected: usize,
    width: f32,
    on_select: impl Fn(&mut State, usize, &mut Tx) + 'static,
    layer: &mut Layer,
) -> El {
    let spot = Spot::of(&s.surfaces, key, label);
    let shown = shown(look, spot, label, trigger, &options, selected);
    let entries: Vec<Entry> = options
        .into_iter()
        .map(|option| Entry { label: option.label, description: option.description, group: option.group, disabled: option.disabled })
        .collect();
    let e = picker::searchable(look, spot, &s.surfaces, shown, &entries, selected, width, ACCESS, on_select, layer);
    stretched(e, trigger)
}

fn shown(look: Look, spot: Spot, label: &str, trigger: Trigger, options: &[Opt], selected: usize) -> El {
    let key = spot.key;
    let value = options.get(selected).map(|option| option.label.clone()).unwrap_or_default();
    match trigger {
        Trigger::Field { full, width } => field_trigger(look, key, label, &value, spot.open, full, width),
        Trigger::Chip { icon, invalid } => chip(look, key, icon, &value, spot.open, invalid).label(format!("{label}: {value}")),
        Trigger::Compact => Chip::new(format!("{key}-value"), value.clone())
            .kind(ChipKind::Field)
            .menu(spot.open)
            .build(look)
            .max_w(340.0)
            .label(format!("{label}: {value}")),
        Trigger::Text => text_trigger(look, key, label, &value, spot.open),
    }
}

fn stretched(e: El, trigger: Trigger) -> El {
    match trigger {
        Trigger::Field { full: true, .. } => e.w_full(),
        _ => e,
    }
}
