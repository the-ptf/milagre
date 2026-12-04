//! The custom theme editor (`CustomThemeEditor.tsx`): the scheme being edited, a row per seed with its swatch and hex
//! field, a preview of the theme, the contrast readout, Start from, and Copy as JSON, Paste JSON and Reset. A valid hex
//! saves as it is typed; every change shows the custom theme.

use rune::{ClipboardContent, El, Family, TextEdit, TextStyle, Tx, col, el, row, text, text_input};

use super::custom::{CustomTheme, ThemeSeeds, custom_contrast, parse_custom_theme, seeds_from, serialize_custom_theme};
use super::model::palette_for;
use super::themes::{DEFAULT_THEME_ID, themes};
use super::{CustomEdit, hex};
use crate::app::State;
use crate::settings::rows::{Opt, select_opts};
use crate::theme::metrics::{CONTROL_SM, RADIUS_CARD, RADIUS_CHIP, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::theme::{Look, Scheme};
use crate::ui::button::{Button, Variant};
use crate::ui::choice::{SegmentSize, segmented};
use crate::ui::overlay::Layer;

pub const SEED_NAMES: [&str; 3] = ["Background", "Text", "Accent"];
pub const NO_CLIPBOARD: &str = "Could not read the clipboard.";
pub const BAD_PASTE: &str = "That isn't a Milagre theme. It needs light and dark, each with background, text and accent hex colors.";

/// `#rrggbb`, the only hex a field saves.
pub fn is_hex6(value: &str) -> bool {
    value.len() == 7 && value.starts_with('#') && value[1..].chars().all(|c| c.is_ascii_hexdigit())
}

fn seed(seeds: &ThemeSeeds, index: usize) -> &str {
    match index {
        0 => &seeds.background,
        1 => &seeds.text,
        _ => &seeds.accent,
    }
}

fn seed_mut(seeds: &mut ThemeSeeds, index: usize) -> &mut String {
    match index {
        0 => &mut seeds.background,
        1 => &mut seeds.text,
        _ => &mut seeds.accent,
    }
}

impl CustomEdit {
    /// The scheme being edited: the one picked, else the one on screen.
    pub fn editing(&self, on_screen_dark: bool) -> Scheme {
        if self.dark.unwrap_or(on_screen_dark) { Scheme::Dark } else { Scheme::Light }
    }

    /// The hex field `index` as shown: what was typed while it still starts from `saved`, else `saved`.
    pub fn shown(&self, index: usize, saved: &str) -> TextEdit {
        if self.sources[index] == saved {
            return self.seeds[index].clone();
        }
        let mut edit = TextEdit::new(saved);
        edit.focused = self.seeds[index].focused;
        edit
    }

    fn draft(&mut self, index: usize, saved: &str) -> &mut TextEdit {
        if self.sources[index] != saved {
            let focused = self.seeds[index].focused;
            let mut edit = TextEdit::new(saved);
            edit.focused = focused;
            edit.anchor = saved.len();
            edit.focus = saved.len();
            self.seeds[index] = edit;
            self.sources[index] = saved.to_string();
        }
        &mut self.seeds[index]
    }
}

impl State {
    fn custom_theme(&self) -> CustomTheme {
        self.settings.store.appearance.custom.clone().unwrap_or_else(|| seeds_from(DEFAULT_THEME_ID))
    }

    /// Saves `theme` as the custom theme and shows it (`save`).
    pub fn save_custom_theme(&mut self, theme: CustomTheme) {
        self.settings_change(|store| {
            store.appearance.custom = Some(theme);
            store.appearance.color_theme = "custom".into();
        });
    }

    /// A seed typed in the hex field: saved once it is `#rrggbb`.
    pub fn edit_seed(&mut self, scheme: Scheme, index: usize) {
        let typed = self.settings.custom.seeds[index].text.trim().to_string();
        if !is_hex6(&typed) {
            return;
        }
        let value = typed.to_lowercase();
        self.settings.custom.paste_error = None;
        let mut theme = self.custom_theme();
        *seed_mut(theme.seeds_mut(scheme), index) = value.clone();
        self.settings.custom.sources[index] = value;
        self.save_custom_theme(theme);
    }

    /// Start from: the theme's page, ink and accent become the custom seeds.
    pub fn start_custom_from(&mut self, id: &'static str) {
        self.settings.custom.base = id;
        self.settings.custom.paste_error = None;
        self.save_custom_theme(seeds_from(id));
    }

    /// Paste JSON with the clipboard's text: a Milagre theme replaces the custom one, anything else says why not.
    pub fn paste_custom_theme(&mut self, clipboard: Option<&str>) {
        let parsed = clipboard.map(parse_custom_theme);
        self.settings.custom.paste_error = match &parsed {
            None => Some(NO_CLIPBOARD.into()),
            Some(None) => Some(BAD_PASTE.into()),
            Some(Some(_)) => None,
        };
        if let Some(Some(theme)) = parsed {
            self.save_custom_theme(theme);
        }
    }

    /// Reset: back to the default theme's seeds.
    pub fn reset_custom_theme(&mut self) {
        self.settings.custom.paste_error = None;
        self.settings.custom.base = DEFAULT_THEME_ID;
        self.save_custom_theme(seeds_from(DEFAULT_THEME_ID));
    }
}

/// `font-mono`: the chosen monospace font, else the system's.
fn mono(look: Look, style: TextStyle) -> TextStyle {
    style.family(look.ap.mono_font.map_or(Family::SystemMono, Family::Named))
}

fn hex_field(look: Look, s: &State, scheme: Scheme, index: usize, saved: &str) -> El {
    let t = look.t;
    let name = SEED_NAMES[index];
    let shown = s.settings.custom.shown(index, saved);
    let source = saved.to_string();
    let input = text_input(&shown, mono(look, weight(TEXT_12, REGULAR)))
        .key(format!("settings/seed/{index}"))
        .label(format!("{name} hex"))
        .caret(t.ink, t.accent.alpha(0.25))
        .color(t.ink)
        .single_line()
        .max_len(7)
        .grow(1.0)
        .min_w(0.0)
        .on_edit(move |s: &mut State| s.settings.custom.draft(index, &source))
        .on_input_change(move |s: &mut State, _: &mut Tx| s.edit_seed(scheme, index))
        .on_focus_change(move |s: &mut State, focused, _: &mut Tx| {
            if !focused {
                s.settings.custom.sources[index].clear();
            }
        });
    row()
        .key(format!("settings/seed/{index}-box"))
        .w(80.0)
        .h(CONTROL_SM)
        .px(8.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .fill(t.field)
        .border(1.0, t.line_strong)
        .child(input)
}

fn color_row(look: Look, s: &State, scheme: Scheme, index: usize, saved: &str, first: bool) -> El {
    let t = look.t;
    let name = SEED_NAMES[index];
    let swatch =
        el().key(format!("settings/seed/{index}/swatch")).role("img").label(name).size(28.0, 28.0).radius(RADIUS_CONTROL).fill(hex(saved));
    let line = row()
        .w_full()
        .px(16.0)
        .py(12.0)
        .gap(16.0)
        .center_y()
        .justify_between()
        .child(text(name).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
        .child(row().gap(8.0).center_y().child(swatch).child(hex_field(look, s, scheme, index, saved)));
    if first { line } else { line.border_sides([1.0, 0.0, 0.0, 0.0], t.line) }
}

fn bar(width: f32, color: rune::Color) -> El {
    el().h(6.0).w(width).radius(3.0).fill(color)
}

/// `Preview`: the custom theme as a small window, sidebar, a reply, code and Send.
pub fn preview(look: Look, theme: &CustomTheme, scheme: Scheme) -> El {
    let p = palette_for("custom", scheme, Some(theme));
    let sidebar = col()
        .w(80.0)
        .h_full()
        .padding(8.0)
        .gap(6.0)
        .fill(hex(&p.canvas))
        .border_sides([0.0, 1.0, 0.0, 0.0], hex(&p.line))
        .child(bar(40.0, hex(&p.ink3)))
        .child(el().h(20.0).w_full().radius(RADIUS_CHIP).fill(hex(&p.hover)))
        .child(bar(48.0, hex(&p.ink3)))
        .child(bar(36.0, hex(&p.ink3)));
    let reply = text("Done. The tests pass.").font(look.ui(weight(TEXT_12, REGULAR))).color(hex(&p.ink));
    let snippet = row()
        .px(8.0)
        .py(4.0)
        .radius(RADIUS_CHIP)
        .fill(hex(&p.inset))
        .child(text("const").font(mono(look, weight(TEXT_11, REGULAR))).color(hex(&p.accent)))
        .child(text(" theme = custom").font(mono(look, weight(TEXT_11, REGULAR))).color(hex(&p.ink2)));
    let send = row()
        .px(12.0)
        .py(4.0)
        .radius(RADIUS_CONTROL)
        .fill(hex(&p.accent))
        .child(text("Send").font(look.ui(weight(TEXT_12, MEDIUM))).color(hex(&p.on_accent)));
    row()
        .key("settings/custom-preview")
        .a11y_hidden()
        .size(256.0, 176.0)
        .radius(RADIUS_CARD)
        .clip_rounded(RADIUS_CARD)
        .fill(hex(&p.page))
        .border(1.0, hex(&p.line))
        .child(sidebar)
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .h_full()
                .padding(12.0)
                .justify_between()
                .child(col().gap(8.0).child(row().px(8.0).py(6.0).radius(RADIUS_CONTROL).fill(hex(&p.surface)).child(reply)).child(snippet))
                .child(row().w_full().child(el().grow(1.0)).child(send)),
        )
}

fn paste_from(s: &mut State, content: &ClipboardContent, _: &mut Tx) {
    let text = content.text();
    s.paste_custom_theme((!text.is_empty()).then_some(text));
}

fn actions(look: Look, s: &State, theme: &CustomTheme, layer: &mut Layer) -> El {
    let t = look.t;
    let options: Vec<Opt> =
        themes().iter().map(|theme| Opt { label: theme.name.into(), group: Some(theme.group.label()), ..Opt::default() }).collect();
    let base = themes().iter().position(|theme| theme.id == s.settings.custom.base).unwrap_or(0);
    let start = select_opts(look, s, "settings/custom-start", "Start from", options, base, 220.0, layer, |s: &mut State, i, _| {
        s.start_custom_from(themes()[i].id);
    });
    let json = serialize_custom_theme(theme);
    let copy =
        Button::new("settings/custom-copy", "Copy as JSON").variant(Variant::Secondary).on_press(move |_: &mut State, tx: &mut Tx| {
            tx.copy(json.clone());
        });
    let paste = Button::new("settings/custom-paste", "Paste JSON")
        .variant(Variant::Secondary)
        .on_press(|_: &mut State, tx: &mut Tx| tx.read_clipboard(paste_from));
    let reset = Button::new("settings/custom-reset", "Reset")
        .variant(Variant::Secondary)
        .on_press(|s: &mut State, _: &mut Tx| s.reset_custom_theme());
    row()
        .w_full()
        .gap(8.0)
        .center_y()
        .child(text("Start from").font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink3))
        .child(start)
        .child(el().grow(1.0))
        .child(copy.build(look))
        .child(paste.build(look))
        .child(reset.build(look))
}

pub fn editor(look: Look, s: &State, layer: &mut Layer) -> El {
    let t = look.t;
    let edit = &s.settings.custom;
    let scheme = edit.editing(look.dark());
    let theme = s.custom_theme();
    let seeds = theme.seeds(scheme).clone();
    let contrast = custom_contrast(&seeds);
    let segment = segmented(
        look,
        "settings/custom-scheme",
        "Editing",
        &["Light", "Dark"],
        usize::from(scheme == Scheme::Dark),
        SegmentSize::Large,
        |s: &mut State, i, _| s.settings.custom.dark = Some(i == 1),
    );
    let rows = col()
        .grow(1.0)
        .min_w(0.0)
        .radius(RADIUS_CARD)
        .fill(t.field.alpha(0.5))
        .children((0..3).map(|i| color_row(look, s, scheme, i, seed(&seeds, i), i == 0)));
    let readout = format!("Text on background: {:.1}:1. Accent on background: {:.1}:1.", contrast.text, contrast.accent);
    col()
        .key("settings/custom-editor")
        .w_full()
        .padding(16.0)
        .gap(12.0)
        .child(
            row()
                .w_full()
                .center_y()
                .justify_between()
                .child(text("Editing").font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
                .child(segment),
        )
        .child(row().w_full().gap(16.0).child(rows).child(preview(look, &theme, scheme)))
        .child(
            text(readout)
                .key("settings/contrast")
                .font(look.ui(weight(TEXT_12, REGULAR)))
                .color(if contrast.weak() { t.orange_ink } else { t.ink3 })
                .w_full()
                .wrap(),
        )
        .child(actions(look, s, &theme, layer))
        .children(edit.paste_error.as_ref().map(|error| {
            text(error.clone())
                .key("settings/custom-error")
                .role("alert")
                .font(look.ui(weight(TEXT_12, REGULAR)))
                .color(t.red_ink)
                .w_full()
                .wrap()
        }))
}
