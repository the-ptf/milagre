//! Settings › Appearance (WP-40, `AppearanceSettings.tsx`, `ThemePicker.tsx`, `CustomThemeEditor.tsx`): mode, the
//! twelve themes and a custom one with its contrast readout, fonts and sizes, the Chat width, provider icons, film
//! grain and dots, plan usage, diff colours and motion. Every change goes through [`State::settings_change`], which
//! writes [`model::AppearanceState`] into the window's Appearance, so the window redraws in it at once.

pub mod color;
pub mod custom;
pub mod model;
pub mod palette;
pub mod themes;

use rune::{El, TextEdit, Tx, col, el, row, text};

use super::rows::{check, group, note, page_title, select, setting};
use crate::app::State;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, SEMIBOLD, TEXT_11, TEXT_12, weight};
use crate::theme::{Look, Scheme};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::choice::{SegmentSize, segmented};
use crate::ui::field::{FieldLook, FieldSize, field};
use crate::ui::overlay::Layer;
use custom::{CustomTheme, ThemeSeeds, custom_contrast, seeds_from};
use model::{
    AppearanceState, CHAT_SIZES, CHAT_WIDTHS, CODE_SIZES, Choices, DIFF_PAIRS, MODES, MONO_FONTS, MOTION_SPEEDS, PROVIDER_ICONS,
    SIDEBAR_SIZES, UI_FONTS, clamp_chat_width, index_of, theme_swatch,
};
use themes::{ThemeGroup, themes};

/// `SIDEBAR_USAGE_PICKS`: id, label, hint.
pub const SIDEBAR_USAGE: [(&str, &str, &str); 4] = [
    ("button", "Button", "A button beside Filters shows every provider's limits"),
    ("meters", "Meters", "A meter per provider; hover one for its limits and reset times"),
    ("compact", "Compact meters", "Provider icons in one line; hover one for its limits"),
    ("off", "Off", "Plan usage stays in Settings › Usage"),
];
pub const USAGE_DISPLAY: [(&str, &str); 2] = [("used", "Used"), ("remaining", "Remaining")];
pub const SEED_NAMES: [&str; 3] = ["Background", "Text", "Accent"];
pub const SEED_INVALID: &str = "Use a color like #1e66f5.";

/// The custom theme's fields as typed, before Apply, and the custom Chat width.
#[derive(Clone, Debug, Default)]
pub struct CustomEdit {
    pub dark: bool,
    pub seeds: [TextEdit; 3],
    pub width: TextEdit,
    pub error: Option<String>,
}

impl CustomEdit {
    /// The fields showing `appearance`'s saved custom seeds and width.
    pub fn of(appearance: &AppearanceState) -> CustomEdit {
        let mut edit = CustomEdit { dark: true, width: TextEdit::new(appearance.chat_width_px.to_string()), ..CustomEdit::default() };
        edit.load(appearance);
        edit
    }

    pub fn scheme(&self) -> Scheme {
        if self.dark { Scheme::Dark } else { Scheme::Light }
    }

    /// Shows the saved seeds of the scheme being edited.
    pub fn load(&mut self, appearance: &AppearanceState) {
        let seeds = appearance.custom.clone().unwrap_or_else(|| seeds_from(appearance.resolved_choice()));
        let ThemeSeeds { background, text, accent } = seeds.seeds(self.scheme()).clone();
        self.seeds = [TextEdit::new(background), TextEdit::new(text), TextEdit::new(accent)];
        self.error = None;
    }

    /// The seeds as typed, when all three are colours.
    pub fn typed(&self) -> Option<ThemeSeeds> {
        let [background, text, accent] = self.seeds.each_ref().map(|edit| edit.text.trim().to_string());
        [&background, &text, &accent].iter().all(|value| color::is_seed(value)).then_some(ThemeSeeds { background, text, accent })
    }
}

impl State {
    /// Apply in the custom theme editor: the typed seeds become the scheme's, and the custom theme the one shown.
    pub fn apply_custom_seeds(&mut self) {
        let edit = &mut self.settings.custom;
        let Some(seeds) = edit.typed() else {
            edit.error = Some(SEED_INVALID.into());
            return;
        };
        edit.error = None;
        let scheme = edit.scheme();
        self.settings_change(|store| {
            let appearance = &mut store.appearance;
            let mut custom = appearance.custom.clone().unwrap_or_else(|| seeds_from(appearance.resolved_choice()));
            *custom.seeds_mut(scheme) = seeds;
            appearance.custom = Some(custom);
            appearance.custom_enabled = true;
            appearance.color_theme = "custom".into();
        });
    }

    /// The custom width field's value, clamped to 600 to 2400, as the Chat width.
    pub fn apply_chat_width(&mut self) {
        let typed = self.settings.custom.width.text.trim().parse::<u32>().unwrap_or(self.settings.store.appearance.chat_width_px);
        let px = clamp_chat_width(typed);
        self.settings.custom.width = TextEdit::new(px.to_string());
        self.settings_change(|store| {
            store.appearance.chat_width = "custom".into();
            store.appearance.chat_width_px = px;
        });
    }

    fn change_appearance(&mut self, change: impl FnOnce(&mut AppearanceState)) {
        self.settings_change(|store| change(&mut store.appearance));
    }
}

fn labels<T>(list: Choices<T>) -> Vec<&'static str> {
    list.iter().map(|(_, label, _)| *label).collect()
}

fn hex(value: &str) -> rune::Color {
    rune::color::hex(value).unwrap_or(rune::Color::BLACK)
}

fn tile(look: Look, s: &State, id: &'static str, name: &str, subtitle: &str, custom: Option<&CustomTheme>) -> El {
    let t = look.t;
    let on = s.settings.store.appearance.resolved_choice() == id;
    let (page, accent) = theme_swatch(id, custom);
    let swatch = row()
        .h(40.0)
        .w_full()
        .px(10.0)
        .gap(6.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .fill(hex(&page))
        .border(1.0, t.line)
        .child(el().size(12.0, 12.0).radius(6.0).fill(hex(&accent)))
        .child(el().h(4.0).w(28.0).radius(2.0).fill(hex(&accent).alpha(0.5)));
    let mut tile = col()
        .key(format!("settings/theme/{id}"))
        .role("radio")
        .label(name)
        .description(subtitle)
        .checked(on)
        .focusable(true)
        .grow(1.0)
        .w(0.0)
        .min_w(0.0)
        .padding(8.0)
        .gap(6.0)
        .radius(RADIUS_CARD)
        .border(if on { 2.0 } else { 1.0 }, if on { t.ink } else { t.line })
        .no_window_drag()
        .child(swatch)
        .child(text(name).font(look.ui(weight(TEXT_12, SEMIBOLD))).color(t.ink).truncate())
        .child(text(subtitle).font(look.ui(TEXT_11)).color(t.ink3).truncate())
        .on_press(move |s: &mut State| s.change_appearance(|a| a.choose_theme(id)));
    if !on {
        tile = tile.hover(t.hover);
    }
    tile
}

fn tile_rows(tiles: Vec<El>) -> El {
    let mut grid = col().gap(8.0).w_full();
    let mut tiles = tiles.into_iter().peekable();
    while tiles.peek().is_some() {
        let mut line = row().gap(8.0).w_full();
        let mut n = 0;
        for tile in tiles.by_ref().take(3) {
            line = line.child(tile);
            n += 1;
        }
        for _ in n..3 {
            line = line.child(el().grow(1.0).w(0.0));
        }
        grid = grid.child(line);
    }
    grid
}

fn picker(look: Look, s: &State) -> El {
    let appearance = &s.settings.store.appearance;
    let mut picker = col().key("settings/themes").role("radiogroup").label("Color theme").focus_group().w_full();
    for group in ThemeGroup::ALL {
        let mut tiles: Vec<El> = themes()
            .iter()
            .filter(|theme| theme.group == group)
            .map(|theme| tile(look, s, theme.id, theme.name, &format!("{} · {}", theme.light_name, theme.dark_name), None))
            .collect();
        if group == ThemeGroup::Milagre && appearance.custom_enabled && appearance.custom.is_some() {
            tiles.push(tile(look, s, "custom", "Custom", "Your colors", appearance.custom.as_ref()));
        }
        let heading = super::rows::row_key(group.label());
        picker = picker
            .child(
                text(group.label())
                    .key(heading)
                    .font(look.ui(weight(TEXT_12, MEDIUM)))
                    .color(look.t.ink3)
                    .mt(16.0)
                    .mb(8.0)
                    .role("heading")
                    .level(3),
            )
            .child(tile_rows(tiles));
    }
    picker
}

fn seed_field(look: Look, s: &State, index: usize) -> El {
    let t = look.t;
    let edit = &s.settings.custom.seeds[index];
    let valid = color::is_seed(edit.text.trim());
    let swatch = el().size(20.0, 20.0).radius(RADIUS_CONTROL).border(1.0, t.line).fill(if valid { hex(edit.text.trim()) } else { t.field });
    let input = field(
        look,
        &format!("settings/seed/{index}"),
        edit,
        FieldSize::Sm,
        FieldLook { label: SEED_NAMES[index], placeholder: "#000000", invalid: !valid },
        move |s: &mut State| &mut s.settings.custom.seeds[index],
    )
    .w(120.0);
    row()
        .gap(8.0)
        .center_y()
        .child(text(SEED_NAMES[index]).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2).w(80.0))
        .child(swatch)
        .child(input)
}

fn readout(look: Look, s: &State) -> El {
    let t = look.t;
    let edit = &s.settings.custom;
    let seeds = edit.typed().or_else(|| s.settings.store.appearance.custom.as_ref().map(|c| c.seeds(edit.scheme()).clone()));
    let Some(seeds) = seeds else { return el() };
    let contrast = custom_contrast(&seeds);
    let words =
        format!("Text {:.1}:1 · Accent {:.1}:1{}", contrast.text, contrast.accent, if contrast.weak() { " · Low contrast" } else { "" });
    text(words).key("settings/contrast").role("status").font(look.ui(weight(TEXT_12, MEDIUM))).color(if contrast.weak() {
        t.orange_ink
    } else {
        t.ink3
    })
}

fn editor(look: Look, s: &State, layer: &mut Layer) -> El {
    let t = look.t;
    let edit = &s.settings.custom;
    let scheme = segmented(
        look,
        "settings/custom-scheme",
        "Edit colors for",
        &["Light", "Dark"],
        usize::from(edit.dark),
        SegmentSize::Small,
        |s: &mut State, i, _| {
            s.settings.custom.dark = i == 1;
            let appearance = s.settings.store.appearance.clone();
            s.settings.custom.load(&appearance);
        },
    );
    let names: Vec<&str> = themes().iter().map(|theme| theme.name).collect();
    let start = select(look, s, "settings/custom-start", "Start from", &names, 0, layer, |s: &mut State, i, _| {
        let id = themes()[i].id;
        s.change_appearance(|a| {
            a.custom = Some(seeds_from(id));
            a.custom_enabled = true;
            a.color_theme = "custom".into();
        });
        let appearance = s.settings.store.appearance.clone();
        s.settings.custom.load(&appearance);
    });
    let apply = Button::new("settings/custom-apply", "Apply colors").variant(Variant::Secondary).size(Size::Sm).on_press(
        |s: &mut State, _: &mut Tx| {
            s.apply_custom_seeds();
        },
    );
    col()
        .key("settings/custom-editor")
        .gap(12.0)
        .px(16.0)
        .pb(16.0)
        .w_full()
        .child(row().gap(12.0).center_y().child(scheme).child(text("Start from").font(look.ui(TEXT_12)).color(t.ink3)).child(start))
        .children((0..3).map(|i| seed_field(look, s, i)))
        .child(row().gap(12.0).center_y().child(apply.build(look)).child(readout(look, s)))
        .children(edit.error.as_ref().map(|error| text(error.clone()).font(look.ui(TEXT_12)).color(t.red_ink).role("alert")))
}

#[allow(clippy::too_many_arguments)]
fn pick_select<T: 'static>(
    look: Look,
    s: &State,
    key: &str,
    title: &str,
    list: Choices<T>,
    current: &str,
    layer: &mut Layer,
    set: fn(&mut AppearanceState, &'static str),
) -> El {
    select(look, s, key, title, &labels(list), index_of(list, current), layer, move |s: &mut State, i, _| {
        let id = list[i].0;
        s.change_appearance(|a| set(a, id));
    })
}

fn typography(look: Look, s: &State, layer: &mut Layer) -> El {
    let a = &s.settings.store.appearance;
    group(
        look,
        s,
        Some("Typography"),
        None,
        vec![
            setting(
                look,
                s,
                "Interface font",
                Some("Used across the app."),
                pick_select(look, s, "settings/ui-font", "Interface font", UI_FONTS, &a.ui_font, layer, |a, id| a.ui_font = id.into()),
            ),
            setting(
                look,
                s,
                "Monospace font",
                Some("Code, diffs and the terminal."),
                pick_select(look, s, "settings/mono-font", "Monospace font", MONO_FONTS, &a.mono_font, layer, |a, id| {
                    a.mono_font = id.into()
                }),
            ),
            setting(
                look,
                s,
                "Sidebar size",
                Some("Project and chat names in the sidebar."),
                pick_select(look, s, "settings/sidebar-size", "Sidebar size", SIDEBAR_SIZES, &a.sidebar_size, layer, |a, id| {
                    a.sidebar_size = id.into()
                }),
            ),
            setting(
                look,
                s,
                "Chat size",
                Some("Messages and the composer."),
                pick_select(look, s, "settings/chat-size", "Chat size", CHAT_SIZES, &a.chat_size, layer, |a, id| a.chat_size = id.into()),
            ),
            setting(
                look,
                s,
                "Code size",
                Some("Code blocks, diffs and the terminal."),
                pick_select(look, s, "settings/code-size", "Code size", CODE_SIZES, &a.code_size, layer, |a, id| a.code_size = id.into()),
            ),
        ],
    )
}

fn layout(look: Look, s: &State, layer: &mut Layer) -> El {
    let a = &s.settings.store.appearance;
    let width =
        pick_select(look, s, "settings/chat-width", "Chat width", CHAT_WIDTHS, &a.chat_width, layer, |a, id| a.chat_width = id.into());
    let width = if a.chat_width == "custom" {
        let custom = field(
            look,
            "settings/chat-width-px",
            &s.settings.custom.width,
            FieldSize::Md,
            FieldLook { label: "Custom Chat width in points", placeholder: "900", invalid: false },
            |s: &mut State| &mut s.settings.custom.width,
        )
        .w(80.0);
        let set = Button::new("settings/chat-width-set", "Set")
            .variant(Variant::Secondary)
            .size(Size::Md)
            .on_press(|s: &mut State, _: &mut Tx| s.apply_chat_width());
        row().gap(8.0).center_y().child(custom).child(set.build(look)).child(width)
    } else {
        width
    };
    let icons = segmented(
        look,
        "settings/provider-icons",
        "Provider icons",
        &labels(PROVIDER_ICONS),
        index_of(PROVIDER_ICONS, &a.provider_icons),
        SegmentSize::Large,
        |s: &mut State, i, _| {
            let id = PROVIDER_ICONS[i].0;
            s.change_appearance(|a| a.provider_icons = id.into());
        },
    );
    group(
        look,
        s,
        Some("Layout"),
        None,
        vec![
            setting(look, s, "Chat width", Some("How wide messages and the composer grow on large screens."), width),
            setting(look, s, "Provider icons", Some("Original colors, or black and white to match the mode."), icons),
            check(look, s, "Film grain", Some("A faint grain over the window and the side panels."), a.grain, |s, on| {
                s.change_appearance(|a| a.grain = on)
            }),
            check(look, s, "Background dots", Some("The dot grid behind the window."), a.dots, |s, on| {
                s.change_appearance(|a| a.dots = on)
            }),
        ],
    )
}

fn plan_usage(look: Look, s: &State, layer: &mut Layer) -> El {
    let store = &s.settings.store;
    let display = USAGE_DISPLAY.iter().position(|(id, _)| *id == store.usage_display).unwrap_or(0);
    let show = select(look, s, "settings/usage-display", "Show usage as", &["Used", "Remaining"], display, layer, |s: &mut State, i, _| {
        s.settings_change(|store| store.usage_display = USAGE_DISPLAY[i].0.into());
    });
    let pick = SIDEBAR_USAGE.iter().position(|(id, _, _)| *id == store.sidebar_usage_pick()).unwrap_or(0);
    let picks: Vec<&str> = SIDEBAR_USAGE.iter().map(|(_, label, _)| *label).collect();
    let in_sidebar = select(look, s, "settings/usage-sidebar", "Show usage in sidebar", &picks, pick, layer, |s: &mut State, i, _| {
        s.settings_change(|store| store.set_sidebar_usage(SIDEBAR_USAGE[i].0));
    });
    group(
        look,
        s,
        Some("Plan usage"),
        None,
        vec![
            setting(look, s, "Show", Some("Claude, Codex and Antigravity plan limits"), show),
            setting(look, s, "Show in sidebar", Some(SIDEBAR_USAGE[pick].2), in_sidebar),
        ],
    )
}

pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    let a = &s.settings.store.appearance;
    let mode = segmented(
        look,
        "settings/mode",
        "Mode",
        &labels(MODES),
        MODES.iter().position(|(_, _, m)| *m == a.mode).unwrap_or(0),
        SegmentSize::Large,
        |s: &mut State, i, _| {
            let mode = MODES[i].2;
            s.change_appearance(|a| a.mode = mode);
        },
    );
    let diffs: Vec<&str> = DIFF_PAIRS.iter().map(|(_, label, _)| *label).collect();
    let diff = DIFF_PAIRS.iter().position(|(id, _, _)| *id == a.diff_colors).unwrap_or(0);
    let diff_select = select(look, s, "settings/diff-colors", "Diff colors", &diffs, diff, layer, |s: &mut State, i, _| {
        let id = DIFF_PAIRS[i].0;
        s.change_appearance(|a| a.diff_colors = id.into());
    });
    let motion = segmented(
        look,
        "settings/motion",
        "Panel animations",
        &labels(MOTION_SPEEDS),
        index_of(MOTION_SPEEDS, &a.motion),
        SegmentSize::Large,
        |s: &mut State, i, _| {
            let id = MOTION_SPEEDS[i].0;
            s.change_appearance(|a| a.motion = id.into());
        },
    );
    let custom_on = a.custom_enabled;
    let mut custom_rows = vec![check(
        look,
        s,
        "Custom theme",
        Some("Build a theme from a few colors. It shows up as \"Custom\" with the Milagre themes."),
        custom_on,
        |s, on| {
            s.change_appearance(|a| a.set_custom_enabled(on));
            let appearance = s.settings.store.appearance.clone();
            s.settings.custom.load(&appearance);
        },
    )];
    if custom_on {
        custom_rows.push(editor(look, s, layer));
    }
    col()
        .w_full()
        .child(page_title(look, "Appearance"))
        .child(group(
            look,
            s,
            None,
            None,
            vec![setting(look, s, "Mode", Some("System follows macOS. Every theme has a light and a dark version. ⇧⌘T switches."), mode)],
        ))
        .child(picker(look, s))
        .child(group(look, s, None, None, custom_rows))
        .child(typography(look, s, layer))
        .child(layout(look, s, layer))
        .child(plan_usage(look, s, layer))
        .child(group(
            look,
            s,
            Some("Diffs"),
            None,
            vec![setting(look, s, "Diff colors", Some("Additions and deletions, including change counts."), diff_select)],
        ))
        .child(group(
            look,
            s,
            Some("Motion"),
            None,
            vec![setting(look, s, "Panel animations", Some("How fast panels open and close. macOS Reduce Motion turns them off."), motion)],
        ))
        .child(note(look, "Fonts this Mac doesn't have fall back to the system font.").mt(16.0))
}
