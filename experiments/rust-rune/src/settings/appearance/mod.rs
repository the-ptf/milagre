//! Settings › Appearance (WP-40, `AppearanceSettings.tsx`, `ThemePicker.tsx`, `CustomThemeEditor.tsx`): mode, the
//! themes and a custom one with its contrast readout, fonts and sizes, the Chat width, provider icons, film grain and
//! dots, plan usage, diff colours and motion. Every change goes through [`State::settings_change`], which writes
//! [`model::AppearanceState`] into the window's Appearance, so the window redraws in it at once.

pub mod color;
pub mod custom;
pub mod editor;

/// The Custom theme checkbox, apart from the group heading of the same name.
pub const CUSTOM_CHECK: &str = "settings/row/custom-theme/check";
pub mod model;
pub mod palette;
pub mod themes;

use rune::{El, Key, KeyEvent, TextEdit, Tx, col, el, row, text, text_input};

use super::rows::{Opt, check, group, page_title, row_key, select, select_opts, setting};
use crate::app::State;
use crate::settings::styles::Styled;
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_MD, RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, TEXT_12, TEXT_13, weight};
use crate::ui::choice::{SegmentSize, segmented};
use crate::ui::overlay::Layer;
use model::{
    AppearanceState, CHAT_SIZES, CHAT_WIDTHS, CODE_SIZES, COMPOSER_STYLES, Choices, DIFF_PAIRS, DiffPair, MODES, MONO_FONTS, MOTION_SPEEDS,
    PROVIDER_ICONS, SIDEBAR_SIZES, UI_FONTS, clamp_chat_width, index_of, theme_swatch,
};
use themes::{DEFAULT_THEME_ID, ThemeGroup, themes};

/// `SIDEBAR_USAGE_PICKS`: id, label, hint.
pub const SIDEBAR_USAGE: [(&str, &str, &str); 4] = [
    ("button", "Button", "A button beside Filters shows every provider's limits"),
    ("meters", "Meters", "A meter per provider; hover one for its limits and reset times"),
    ("compact", "Compact meters", "Provider icons in one line; hover one for its limits"),
    ("off", "Off", "Plan usage stays in Settings › Usage"),
];
pub const USAGE_DISPLAY: [(&str, &str); 2] = [("used", "Used"), ("remaining", "Remaining")];

/// What the custom theme editor and the custom width field hold between saves.
#[derive(Clone, Debug)]
pub struct CustomEdit {
    /// The scheme picked in the editor; the one on screen until then.
    pub dark: Option<bool>,
    /// The hex fields as typed.
    pub seeds: [TextEdit; 3],
    /// The saved hex each field's typing started from; another saved value shows instead of the typing.
    pub sources: [String; 3],
    pub width: TextEdit,
    /// Start from's theme.
    pub base: &'static str,
    pub paste_error: Option<String>,
}

impl Default for CustomEdit {
    fn default() -> Self {
        CustomEdit {
            dark: None,
            seeds: Default::default(),
            sources: Default::default(),
            width: TextEdit::default(),
            base: DEFAULT_THEME_ID,
            paste_error: None,
        }
    }
}

impl CustomEdit {
    /// The editor at rest, its width field showing `appearance`'s custom width.
    pub fn of(appearance: &AppearanceState) -> CustomEdit {
        CustomEdit { width: TextEdit::new(appearance.chat_width_px.to_string()), ..CustomEdit::default() }
    }
}

impl State {
    /// The custom width field's value, clamped to 600 to 2400, as the Chat width; an empty field puts the saved one
    /// back (`ChatWidthField`).
    pub fn commit_chat_width(&mut self) {
        let saved = self.settings.store.appearance.chat_width_px;
        let typed = self.settings.custom.width.text.trim().to_string();
        let px = if typed.is_empty() { saved } else { clamp_chat_width(typed.parse::<u32>().unwrap_or(u32::MAX)) };
        self.settings.custom.width = TextEdit::new(px.to_string());
        if px != saved {
            self.change_appearance(|a| a.chat_width_px = px);
        }
    }

    /// Keeps the width field to digits as it is typed.
    fn digits_only(&mut self) {
        let edit = &mut self.settings.custom.width;
        if edit.text.chars().all(|c| c.is_ascii_digit()) {
            return;
        }
        let digits: String = edit.text.chars().filter(char::is_ascii_digit).collect();
        let mut next = TextEdit::new(digits.clone());
        next.focused = edit.focused;
        next.anchor = digits.len();
        next.focus = digits.len();
        *edit = next;
    }

    pub fn change_appearance(&mut self, change: impl FnOnce(&mut AppearanceState)) {
        self.settings_change(|store| change(&mut store.appearance));
    }
}

fn labels<T>(list: Choices<T>) -> Vec<&'static str> {
    list.iter().map(|(_, label, _)| *label).collect()
}

pub(crate) fn hex(value: &str) -> rune::Color {
    rune::color::hex(value).unwrap_or(rune::Color::BLACK)
}

/// The line under a theme tile's name.
pub fn tile_detail(id: &str, light_name: &str) -> String {
    match id {
        "milagre-blue" => "Default".into(),
        "gray" => "Classic".into(),
        "black" => "True black".into(),
        _ => format!("Light: {light_name}"),
    }
}

fn tile(look: Look, s: &State, id: &'static str, label: String, name: &str, detail: &str) -> El {
    let t = look.t;
    let appearance = &s.settings.store.appearance;
    let on = appearance.color_theme == id;
    let (page, accent) = theme_swatch(id, appearance.custom.as_ref());
    let swatch = el()
        .size(32.0, 32.0)
        .radius(16.0)
        .clip_rounded(16.0)
        .fill(hex(&page))
        .border(1.0, t.line)
        .a11y_hidden()
        .child(el().absolute(16.0, 16.0).size(16.0, 16.0).fill(hex(&accent)));
    row()
        .key(format!("settings/theme/{id}"))
        .role("radio")
        .label(label)
        .checked(on)
        .focusable(true)
        .focus_selected(on)
        .grow(1.0)
        .w(0.0)
        .min_w(0.0)
        .padding(12.0)
        .gap(12.0)
        .center_y()
        .radius(RADIUS_CARD)
        .fill(t.surface)
        .hover(t.hover)
        .border(if on { 2.0 } else { 1.0 }, if on { t.ink } else { t.line })
        .no_window_drag()
        .child(swatch)
        .child(col().min_w(0.0).child(text(name).medium13(look).truncate()).child(text(detail).hint12(look).truncate()))
        .on_press(move |s: &mut State| s.change_appearance(|a| a.choose_theme(id)))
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
            line = line.child(el().grow(1.0).w(0.0).padding(12.0));
        }
        grid = grid.child(line);
    }
    grid
}

fn picker(look: Look, s: &State) -> El {
    let appearance = &s.settings.store.appearance;
    let mut picker = col().key("settings/themes").role("radiogroup").label("Theme").focus_group().gap(20.0).w_full().mt(24.0);
    for group in ThemeGroup::ALL {
        let mut tiles: Vec<El> = themes()
            .iter()
            .filter(|theme| theme.group == group)
            .map(|theme| {
                let label = if group == ThemeGroup::Milagre { theme.name.to_string() } else { format!("{} {}", group.label(), theme.name) };
                tile(look, s, theme.id, label, theme.name, &tile_detail(theme.id, theme.light_name))
            })
            .collect();
        if group == ThemeGroup::Milagre && appearance.custom_enabled && appearance.custom.is_some() {
            tiles.push(tile(look, s, "custom", "Custom".into(), "Custom", "Your colors"));
        }
        let heading = text(group.label())
            .key(row_key(group.label()))
            .role("heading")
            .level(3)
            .font(look.ui(weight(TEXT_12, MEDIUM)))
            .color(look.t.ink3)
            .px(4.0)
            .mb(8.0);
        picker = picker.child(col().w_full().child(heading).child(tile_rows(tiles)));
    }
    picker
}

/// `pxOptions`: each size as `N px`, the default one noted.
fn px_options<T: Copy>(list: Choices<T>, px: impl Fn(T) -> f32) -> Vec<Opt> {
    list.iter()
        .map(|(id, _, value)| Opt {
            label: format!("{} px", px(*value)),
            description: (*id == "default").then(|| "default".into()),
            ..Opt::default()
        })
        .collect()
}

/// `fontOptions`: each font by name, the system one noted.
fn font_options(list: Choices<Option<&'static str>>) -> Vec<Opt> {
    list.iter()
        .map(|(id, label, _)| Opt { label: (*label).into(), description: (*id == "system").then(|| "default".into()), ..Opt::default() })
        .collect()
}

fn plain_options<T>(list: Choices<T>) -> Vec<Opt> {
    labels(list).into_iter().map(Opt::new).collect()
}

/// A select over one of the option lists, saving the picked id with `set`.
struct Pick<T: 'static> {
    key: &'static str,
    title: &'static str,
    list: Choices<T>,
    options: Vec<Opt>,
    width: f32,
    set: fn(&mut AppearanceState, &'static str),
}

impl<T> Pick<T> {
    fn build(self, look: Look, s: &State, current: &str, layer: &mut Layer) -> El {
        let Pick { key, title, list, options, width, set } = self;
        select_opts(look, s, key, title, options, index_of(list, current), width, layer, move |s: &mut State, i, _| {
            let id = list[i].0;
            s.change_appearance(|a| set(a, id));
        })
    }
}

fn typography(look: Look, s: &State, layer: &mut Layer) -> El {
    let a = &s.settings.store.appearance;
    let ui = Pick {
        key: "settings/ui-font",
        title: "Interface font",
        list: UI_FONTS,
        options: font_options(UI_FONTS),
        width: 260.0,
        set: |a, id| a.ui_font = id.into(),
    };
    let mono = Pick {
        key: "settings/mono-font",
        title: "Monospace font",
        list: MONO_FONTS,
        options: font_options(MONO_FONTS),
        width: 260.0,
        set: |a, id| a.mono_font = id.into(),
    };
    let sidebar = Pick {
        key: "settings/sidebar-size",
        title: "Sidebar size",
        list: SIDEBAR_SIZES,
        options: px_options(SIDEBAR_SIZES, |delta| 13.0 + delta),
        width: 160.0,
        set: |a, id| a.sidebar_size = id.into(),
    };
    let chat = Pick {
        key: "settings/chat-size",
        title: "Chat size",
        list: CHAT_SIZES,
        options: px_options(CHAT_SIZES, |px| px),
        width: 160.0,
        set: |a, id| a.chat_size = id.into(),
    };
    let code = Pick {
        key: "settings/code-size",
        title: "Code size",
        list: CODE_SIZES,
        options: px_options(CODE_SIZES, |px| px),
        width: 160.0,
        set: |a, id| a.code_size = id.into(),
    };
    group(
        look,
        s,
        Some("Typography"),
        None,
        vec![
            setting(look, s, "Interface font", Some("Used across the app."), ui.build(look, s, &a.ui_font, layer)),
            setting(look, s, "Monospace font", Some("Code, diffs and the terminal."), mono.build(look, s, &a.mono_font, layer)),
            setting(
                look,
                s,
                "Sidebar size",
                Some("Project and chat names in the sidebar."),
                sidebar.build(look, s, &a.sidebar_size, layer),
            ),
            setting(look, s, "Chat size", Some("Messages and the composer."), chat.build(look, s, &a.chat_size, layer)),
            setting(look, s, "Code size", Some("Code blocks, diffs and the terminal."), code.build(look, s, &a.code_size, layer)),
        ],
    )
}

fn width_keys(s: &mut State, ev: &KeyEvent, _: &mut Tx) -> bool {
    if ev.key != Key::Escape {
        return false;
    }
    let mut saved = TextEdit::new(s.settings.store.appearance.chat_width_px.to_string());
    saved.focused = s.settings.custom.width.focused;
    s.settings.custom.width = saved;
    true
}

/// `ChatWidthField`: digits right-aligned with a px suffix; Enter or blur saves the clamped value, Escape restores the
/// saved one.
fn width_field(look: Look, s: &State) -> El {
    let t = look.t;
    let style = look.ui(weight(TEXT_13, MEDIUM));
    let input = text_input(&s.settings.custom.width, style)
        .key("settings/chat-width-px")
        .label("Custom chat width in pixels")
        .caret(t.ink, t.accent.alpha(0.25))
        .color(t.ink)
        .single_line()
        .align(rune::Align::End)
        .w(48.0)
        .on_edit(|s: &mut State| &mut s.settings.custom.width)
        .on_input_change(|s: &mut State, _: &mut Tx| s.digits_only())
        .on_input_key(width_keys)
        .on_submit(|s: &mut State, _: &mut Tx| s.commit_chat_width())
        .on_focus_change(|s: &mut State, focused, _: &mut Tx| {
            if !focused {
                s.commit_chat_width();
            }
        });
    row()
        .key("settings/chat-width-px-box")
        .h(CONTROL_MD)
        .pl(12.0)
        .pr(10.0)
        .gap(6.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .fill(t.field)
        .border(1.0, t.line_strong)
        .child(input)
        .child(text("px").font(style).color(t.ink3))
}

fn layout(look: Look, s: &State, layer: &mut Layer) -> El {
    let a = &s.settings.store.appearance;
    let width = Pick {
        key: "settings/chat-width",
        title: "Chat width",
        list: CHAT_WIDTHS,
        options: plain_options(CHAT_WIDTHS),
        width: 200.0,
        set: |a, id| a.chat_width = id.into(),
    };
    let width = row().gap(8.0).center_y().children((a.chat_width == "custom").then(|| width_field(look, s))).child(width.build(
        look,
        s,
        &a.chat_width,
        layer,
    ));
    let icons = Pick {
        key: "settings/provider-icons",
        title: "Provider icons",
        list: PROVIDER_ICONS,
        options: plain_options(PROVIDER_ICONS),
        width: 200.0,
        set: |a, id| a.provider_icons = id.into(),
    };
    let composer = Pick {
        key: "settings/composer",
        title: "Composer",
        list: COMPOSER_STYLES,
        options: plain_options(COMPOSER_STYLES),
        width: 200.0,
        set: |a, id| a.composer = id.into(),
    };
    group(
        look,
        s,
        Some("Layout"),
        None,
        vec![
            setting(look, s, "Chat width", Some("How wide messages and the composer grow on large screens."), width),
            setting(
                look,
                s,
                "Composer",
                Some("Compact keeps the prompt on one row until it wraps."),
                composer.build(look, s, &a.composer, layer),
            ),
            setting(
                look,
                s,
                "Provider icons",
                Some("Original colors, or black and white to match the mode."),
                icons.build(look, s, &a.provider_icons, layer),
            ),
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

/// `DiffDots`: additions then deletions in the pair's colours; the default pair shows the theme's green and red.
fn diff_dots(look: Look, pair: &DiffPair) -> El {
    let (add, remove) = match pair.2 {
        Some([light, dark]) => {
            let (add, remove) = if look.dark() { dark } else { light };
            (hex(add), hex(remove))
        }
        None => (look.t.green, look.t.red),
    };
    let dot = |color| el().size(10.0, 10.0).radius(5.0).fill(color);
    row().gap(4.0).a11y_hidden().child(dot(add)).child(dot(remove))
}

fn diffs(look: Look, s: &State, layer: &mut Layer) -> El {
    let a = &s.settings.store.appearance;
    let options: Vec<Opt> =
        DIFF_PAIRS.iter().map(|pair| Opt { label: pair.1.into(), lead: Some(diff_dots(look, pair)), ..Opt::default() }).collect();
    let current = DIFF_PAIRS.iter().position(|(id, _, _)| *id == a.diff_colors).unwrap_or(0);
    let select = select_opts(look, s, "settings/diff-colors", "Diff colors", options, current, 220.0, layer, |s: &mut State, i, _| {
        let id = DIFF_PAIRS[i].0;
        s.change_appearance(|a| a.diff_colors = id.into());
    });
    group(
        look,
        s,
        Some("Diffs"),
        None,
        vec![setting(look, s, "Diff colors", Some("Additions and deletions, including change counts."), select)],
    )
}

fn motion(look: Look, s: &State, layer: &mut Layer) -> El {
    let a = &s.settings.store.appearance;
    let speed = Pick {
        key: "settings/motion",
        title: "Panel animations",
        list: MOTION_SPEEDS,
        options: plain_options(MOTION_SPEEDS),
        width: 160.0,
        set: |a, id| a.motion = id.into(),
    };
    group(
        look,
        s,
        Some("Motion"),
        None,
        vec![setting(
            look,
            s,
            "Panel animations",
            Some("How fast panels open and close. macOS Reduce Motion turns them off."),
            speed.build(look, s, &a.motion, layer),
        )],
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
    let mut custom_rows = vec![
        check(
            look,
            s,
            "Custom theme",
            Some("Build a theme from a few colors. It shows up as \"Custom\" with the Milagre themes."),
            a.custom_enabled,
            |s, on| s.change_appearance(|a| a.set_custom_enabled(on)),
        )
        .key(CUSTOM_CHECK),
    ];
    if a.custom_enabled {
        custom_rows.push(editor::editor(look, s, layer));
    }
    col()
        .w_full()
        .child(page_title(look, "Appearance"))
        .child(group(
            look,
            s,
            Some("Mode"),
            None,
            vec![setting(look, s, "Mode", Some("System follows macOS. Every theme has a light and a dark version. ⇧⌘T switches."), mode)],
        ))
        .child(picker(look, s))
        .child(group(look, s, Some("Custom theme"), None, custom_rows))
        .child(typography(look, s, layer))
        .child(layout(look, s, layer))
        .child(plan_usage(look, s, layer))
        .child(diffs(look, s, layer))
        .child(motion(look, s, layer))
}
