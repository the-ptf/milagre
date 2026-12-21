//! What Settings › Appearance edits and how it reaches the window: the option lists of `@milagre/shared/appearance`,
//! the theme choice (`resolveThemeSettings`, `resolvePalette` in `themes/index.ts`) and [`AppearanceState::apply`],
//! which writes the [`crate::theme::Appearance`] every view reads.

use std::collections::HashMap;
use std::sync::Mutex;

use serde_json::{Map, Value, json};

use super::color::with_alpha;
use super::custom::{CustomTheme, custom_source, parse_custom_theme, seeds_from, serialize_custom_theme};
use super::palette::{Palette, Scheme, build_palette, rgba};
use super::themes::{DEFAULT_THEME_ID, is_theme_id, theme_palette};
use crate::theme::appearance::{Appearance, ColorMode, MotionSpeed, ThemePair};

/// `{ id, label, value }` options, as the lists in `appearance.mjs`.
pub type Choices<T> = &'static [(&'static str, &'static str, T)];

pub const MODES: Choices<ColorMode> =
    &[("system", "System", ColorMode::System), ("light", "Light", ColorMode::Light), ("dark", "Dark", ColorMode::Dark)];
pub const SIDEBAR_SIZES: Choices<f32> =
    &[("small", "Small", -1.0), ("default", "Default", 0.0), ("large", "Large", 1.0), ("larger", "Larger", 2.0)];
pub const CHAT_SIZES: Choices<f32> = &[
    ("small", "Small", 13.0),
    ("default", "Default", 14.0),
    ("medium", "Medium", 15.0),
    ("large", "Large", 16.0),
    ("larger", "Larger", 17.0),
];
pub const CODE_SIZES: Choices<f32> =
    &[("small", "Small", 11.0), ("default", "Default", 12.0), ("medium", "Medium", 13.0), ("large", "Large", 14.0)];
/// The Chat column's limit: Comfortable 704, Wide 1024; Full fills the card and Custom uses its own width.
pub const CHAT_WIDTHS: Choices<Option<f32>> =
    &[("comfortable", "Comfortable", Some(704.0)), ("wide", "Wide", Some(1024.0)), ("full", "Full", None), ("custom", "Custom", None)];
pub const MOTION_SPEEDS: Choices<MotionSpeed> =
    &[("normal", "Normal", MotionSpeed::Normal), ("fast", "Fast", MotionSpeed::Fast), ("off", "Off", MotionSpeed::Off)];
pub const COMPOSER_STYLES: Choices<()> = &[("expanded", "Expanded", ()), ("compact", "Compact", ())];
pub const PROVIDER_ICONS: Choices<()> = &[("original", "Original", ()), ("simplified", "Simplified", ())];
/// Font families by id; the first is the system font (no family).
pub const UI_FONTS: Choices<Option<&'static str>> = &[
    ("system", "System (SF Pro)", None),
    ("inter", "Inter", Some("Inter")),
    ("geist", "Geist", Some("Geist")),
    ("ibm-plex-sans", "IBM Plex Sans", Some("IBM Plex Sans")),
    ("source-sans-3", "Source Sans 3", Some("Source Sans 3")),
    ("helvetica-neue", "Helvetica Neue", Some("Helvetica Neue")),
    ("avenir-next", "Avenir Next", Some("Avenir Next")),
    ("charter", "Charter", Some("Charter")),
    ("iowan-old-style", "Iowan Old Style", Some("Iowan Old Style")),
    ("atkinson-hyperlegible", "Atkinson Hyperlegible", Some("Atkinson Hyperlegible")),
];
pub const MONO_FONTS: Choices<Option<&'static str>> = &[
    ("system", "System (SF Mono)", None),
    ("jetbrains-mono", "JetBrains Mono", Some("JetBrains Mono")),
    ("fira-code", "Fira Code", Some("Fira Code")),
    ("geist-mono", "Geist Mono", Some("Geist Mono")),
    ("cascadia-code", "Cascadia Code", Some("Cascadia Code")),
    ("ibm-plex-mono", "IBM Plex Mono", Some("IBM Plex Mono")),
    ("source-code-pro", "Source Code Pro", Some("Source Code Pro")),
    ("menlo", "Menlo", Some("Menlo")),
    ("monaco", "Monaco", Some("Monaco")),
    ("berkeley-mono", "Berkeley Mono", Some("Berkeley Mono")),
    ("iosevka", "Iosevka", Some("Iosevka")),
];

/// A colour-blind friendly diff pair: add and remove per scheme. Red & green keeps each theme's own colours.
pub type DiffPair = (&'static str, &'static str, Option<[(&'static str, &'static str); 2]>);

pub const DIFF_PAIRS: &[DiffPair] = &[
    ("red-green", "Red & green", None),
    ("blue-orange", "Blue & orange", Some([("#1f6feb", "#d9480f"), ("#58a6ff", "#ff8c42")])),
    ("purple-yellow", "Purple & yellow", Some([("#8250df", "#b08800"), ("#bc8cff", "#e3b341")])),
];

pub const CHAT_WIDTH_PX_MIN: u32 = 600;
pub const CHAT_WIDTH_PX_MAX: u32 = 2400;

/// The custom Chat width, clamped to 600..2400 (`clampChatWidth`).
pub fn clamp_chat_width(px: u32) -> u32 {
    px.clamp(CHAT_WIDTH_PX_MIN, CHAT_WIDTH_PX_MAX)
}

/// The index of `id` in `list`, or 0 (each list's default is a valid id).
pub fn index_of<T>(list: Choices<T>, id: &str) -> usize {
    list.iter().position(|(key, _, _)| *key == id).unwrap_or(0)
}

fn value_of<T: Copy>(list: Choices<T>, id: &str, fallback: T) -> T {
    list.iter().find(|(key, _, _)| *key == id).map_or(fallback, |(_, _, v)| *v)
}

/// Everything Appearance edits: the mode, the colour theme, the custom theme and `AppSettings.appearance`.
#[derive(Clone, Debug, PartialEq)]
pub struct AppearanceState {
    pub mode: ColorMode,
    /// A registered theme id, or `"custom"`.
    pub color_theme: String,
    pub custom_enabled: bool,
    pub custom: Option<CustomTheme>,
    pub ui_font: String,
    pub mono_font: String,
    pub sidebar_size: String,
    pub chat_size: String,
    pub code_size: String,
    pub chat_width: String,
    pub chat_width_px: u32,
    pub grain: bool,
    pub dots: bool,
    pub provider_icons: String,
    pub composer: String,
    pub diff_colors: String,
    pub motion: String,
}

impl Default for AppearanceState {
    fn default() -> Self {
        AppearanceState {
            mode: ColorMode::System,
            color_theme: DEFAULT_THEME_ID.into(),
            custom_enabled: false,
            custom: None,
            ui_font: "system".into(),
            mono_font: "system".into(),
            sidebar_size: "default".into(),
            chat_size: "default".into(),
            code_size: "default".into(),
            chat_width: "comfortable".into(),
            chat_width_px: 900,
            grain: true,
            dots: true,
            provider_icons: "original".into(),
            composer: "expanded".into(),
            diff_colors: "red-green".into(),
            motion: "normal".into(),
        }
    }
}

fn mode_id(mode: ColorMode) -> &'static str {
    MODES.iter().find(|(_, _, m)| *m == mode).map_or("system", |(id, _, _)| id)
}

impl AppearanceState {
    /// The choice in effect: custom needs the switch on and saved seeds (`resolveThemeSettings`).
    pub fn resolved_choice(&self) -> &str {
        if self.color_theme == "custom" {
            return if self.custom_enabled && self.custom.is_some() { "custom" } else { DEFAULT_THEME_ID };
        }
        if is_theme_id(&self.color_theme) { &self.color_theme } else { DEFAULT_THEME_ID }
    }

    /// Picks a registered theme, or the custom one.
    pub fn choose_theme(&mut self, id: &str) {
        if id == "custom" || is_theme_id(id) {
            self.color_theme = id.to_string();
        }
    }

    /// The Custom theme checkbox: off falls back to the default theme when custom was chosen; on seeds the custom
    /// theme from the current one and selects it.
    pub fn set_custom_enabled(&mut self, enabled: bool) {
        self.custom_enabled = enabled;
        if !enabled {
            if self.color_theme == "custom" {
                self.color_theme = DEFAULT_THEME_ID.into();
            }
            return;
        }
        let from = if self.color_theme == "custom" { DEFAULT_THEME_ID.to_string() } else { self.color_theme.clone() };
        if self.custom.is_none() {
            self.custom = Some(seeds_from(&from));
        }
        self.color_theme = "custom".into();
    }

    /// The Chat column's limit in points; `None` fills the card.
    pub fn chat_width_limit(&self) -> Option<f32> {
        if self.chat_width == "custom" {
            return Some(clamp_chat_width(self.chat_width_px) as f32);
        }
        value_of(CHAT_WIDTHS, &self.chat_width, Some(704.0))
    }

    /// Writes this state into the Appearance the window draws with: mode, fonts, sizes, width, motion and colours.
    pub fn apply(&self, ap: &mut Appearance) {
        ap.mode = self.mode;
        ap.ui_font = value_of(UI_FONTS, &self.ui_font, None);
        ap.mono_font = value_of(MONO_FONTS, &self.mono_font, None);
        ap.sidebar_delta = value_of(SIDEBAR_SIZES, &self.sidebar_size, 0.0);
        ap.chat_size = value_of(CHAT_SIZES, &self.chat_size, 14.0);
        ap.code_size = value_of(CODE_SIZES, &self.code_size, 12.0);
        ap.chat_width = self.chat_width_limit();
        ap.motion = value_of(MOTION_SPEEDS, &self.motion, MotionSpeed::Normal);
        ap.grain = self.grain;
        ap.dots = self.dots;
        ap.compact_composer = self.composer == "compact";
        ap.themes = theme_pair(self.resolved_choice(), &self.diff_colors, self.custom.as_ref());
    }

    /// Reads `theme`, `colorTheme`, `customThemeEnabled`, `customTheme` and `appearance` from the settings object.
    pub fn read(settings: &Map<String, Value>) -> Self {
        let d = Self::default();
        let text = |value: Option<&Value>, fallback: &str| value.and_then(Value::as_str).unwrap_or(fallback).to_string();
        let appearance = settings.get("appearance").and_then(Value::as_object);
        let field = |key: &str, fallback: &str| text(appearance.and_then(|a| a.get(key)), fallback);
        let on = |key: &str| appearance.and_then(|a| a.get(key)).and_then(Value::as_str).is_none_or(|v| v != "off");
        AppearanceState {
            mode: value_of(MODES, settings.get("theme").and_then(Value::as_str).unwrap_or("system"), ColorMode::System),
            color_theme: text(settings.get("colorTheme"), &d.color_theme),
            custom_enabled: settings.get("customThemeEnabled").and_then(Value::as_bool).unwrap_or(false),
            custom: settings.get("customTheme").filter(|v| !v.is_null()).and_then(|v| parse_custom_theme(&v.to_string())),
            ui_font: field("uiFont", &d.ui_font),
            mono_font: field("monoFont", &d.mono_font),
            sidebar_size: field("sidebarSize", &d.sidebar_size),
            chat_size: field("chatSize", &d.chat_size),
            code_size: field("codeSize", &d.code_size),
            chat_width: field("chatWidth", &d.chat_width),
            chat_width_px: appearance.and_then(|a| a.get("chatWidthPx")).and_then(Value::as_u64).map_or(d.chat_width_px, |px| px as u32),
            grain: on("grain"),
            dots: on("dots"),
            provider_icons: field("providerIcons", &d.provider_icons),
            composer: field("composer", &d.composer),
            diff_colors: field("diffColors", &d.diff_colors),
            motion: field("motion", &d.motion),
        }
    }

    /// Writes the same keys back, `appearance` merged over `base` so keys this window doesn't edit survive.
    pub fn write(&self, settings: &mut Map<String, Value>) {
        let on = |flag: bool| if flag { "on" } else { "off" };
        settings.insert("theme".into(), json!(mode_id(self.mode)));
        settings.insert("colorTheme".into(), json!(self.color_theme));
        settings.insert("customThemeEnabled".into(), json!(self.custom_enabled));
        let custom = self.custom.as_ref().and_then(|c| serde_json::from_str(&serialize_custom_theme(c)).ok()).unwrap_or(Value::Null);
        settings.insert("customTheme".into(), custom);
        let mut appearance = settings.get("appearance").and_then(Value::as_object).cloned().unwrap_or_default();
        for (key, value) in [
            ("uiFont", json!(self.ui_font)),
            ("monoFont", json!(self.mono_font)),
            ("sidebarSize", json!(self.sidebar_size)),
            ("chatSize", json!(self.chat_size)),
            ("codeSize", json!(self.code_size)),
            ("chatWidth", json!(self.chat_width)),
            ("chatWidthPx", json!(self.chat_width_px)),
            ("grain", json!(on(self.grain))),
            ("dots", json!(on(self.dots))),
            ("providerIcons", json!(self.provider_icons)),
            ("composer", json!(self.composer)),
            ("diffColors", json!(self.diff_colors)),
            ("motion", json!(self.motion)),
        ] {
            appearance.insert(key.into(), value);
        }
        settings.insert("appearance".into(), Value::Object(appearance));
    }
}

/// `resolvePalette`: `custom` without a custom theme, or an unknown id, falls back to Milagre Blue.
pub fn palette_for(choice: &str, scheme: Scheme, custom: Option<&CustomTheme>) -> Palette {
    match (choice, custom) {
        ("custom", Some(custom)) => build_palette(&custom_source(custom.seeds(scheme)), scheme),
        _ => theme_palette(choice, scheme),
    }
}

/// A picker tile's swatch: the dark palette's page and accent (`themeSwatch`).
pub fn theme_swatch(choice: &str, custom: Option<&CustomTheme>) -> (String, String) {
    let p = palette_for(choice, Scheme::Dark, custom);
    (p.page, p.accent)
}

/// The theme a scheme draws, the diff pair's colours over its diff tints (14% and 28%, so they sit on any surface).
pub fn build_theme(choice: &str, diff: &str, custom: Option<&CustomTheme>, scheme: Scheme) -> crate::theme::Theme {
    let mut theme = palette_for(choice, scheme, custom).to_theme(scheme);
    let pair = DIFF_PAIRS.iter().find(|p| p.0 == diff).and_then(|p| p.2);
    if let Some(pair) = pair {
        let (add, remove) = pair[usize::from(scheme == Scheme::Dark)];
        theme.diff_add = rgba(&with_alpha(add, 0.14));
        theme.diff_add_word = rgba(&with_alpha(add, 0.28));
        theme.diff_remove = rgba(&with_alpha(remove, 0.14));
        theme.diff_remove_word = rgba(&with_alpha(remove, 0.28));
    }
    theme
}

/// The interned light and dark themes of a choice; `None` for Milagre Blue with its own diff colours, which the
/// window draws from [`crate::theme::colors`]. Each distinct choice is built once and kept for the process.
pub fn theme_pair(choice: &str, diff: &str, custom: Option<&CustomTheme>) -> Option<&'static ThemePair> {
    if choice == DEFAULT_THEME_ID && DIFF_PAIRS.iter().find(|p| p.0 == diff).is_none_or(|p| p.2.is_none()) {
        return None;
    }
    static PAIRS: Mutex<Option<HashMap<String, &'static ThemePair>>> = Mutex::new(None);
    let seeds = if choice == "custom" { custom.map(serialize_custom_theme).unwrap_or_default() } else { String::new() };
    let key = format!("{choice}|{diff}|{seeds}");
    let mut pairs = PAIRS.lock().unwrap_or_else(|p| p.into_inner());
    let pairs = pairs.get_or_insert_with(HashMap::new);
    let pair = pairs.entry(key).or_insert_with(|| {
        Box::leak(Box::new(ThemePair {
            light: build_theme(choice, diff, custom, Scheme::Light),
            dark: build_theme(choice, diff, custom, Scheme::Dark),
        }))
    });
    Some(*pair)
}
