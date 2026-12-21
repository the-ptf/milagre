//! Settings › Appearance: theme, fonts, text sizes and the Chat column. Views read text steps through it, so a change
//! re-lays the window on the next frame; the steps themselves live in [`super::typography`].

use rune::{Family, TextStyle};

use super::typography::{CHAT_TEXT, CODE_TEXT, resize};
use super::{Scheme, Theme};

/// A theme's two schemes, built once and kept for the window's life (`settings::appearance` interns them).
#[derive(Debug, PartialEq)]
pub struct ThemePair {
    pub light: Theme,
    pub dark: Theme,
}

impl ThemePair {
    pub fn get(&self, scheme: Scheme) -> &Theme {
        match scheme {
            Scheme::Light => &self.light,
            Scheme::Dark => &self.dark,
        }
    }
}

/// Light, dark, or the system's.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ColorMode {
    #[default]
    System,
    Light,
    Dark,
}

/// Settings › Appearance › Animations: how fast motion runs (`MOTION_SPEEDS` in `@milagre/shared/appearance`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum MotionSpeed {
    #[default]
    Normal,
    Fast,
    Off,
}

impl MotionSpeed {
    /// The factor durations are multiplied by: 1, 0.6, or 0 for no motion.
    pub fn scale(self) -> f32 {
        match self {
            MotionSpeed::Normal => 1.0,
            MotionSpeed::Fast => 0.6,
            MotionSpeed::Off => 0.0,
        }
    }
}

/// The Appearance box's default width: `--chat-width`, the `.chat-column`'s max width.
pub const DEFAULT_CHAT_WIDTH: f32 = 704.0;
/// The `.chat-column`'s side padding (`px-3`) inside that width.
pub const COLUMN_PAD: f32 = 12.0;
/// The Chat column's text width while the Appearance box is at its default.
pub const DEFAULT_COLUMN: f32 = DEFAULT_CHAT_WIDTH - 2.0 * COLUMN_PAD;
/// The narrowest the Chat column gets.
pub const MIN_COLUMN: f32 = 240.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Appearance {
    pub mode: ColorMode,
    /// The UI font by family name; `None` is the system UI font.
    pub ui_font: Option<&'static str>,
    /// The code font by family name; `None` is the system's monospaced UI font.
    pub mono_font: Option<&'static str>,
    pub chat_size: f32,
    pub code_size: f32,
    /// Added to every sidebar text step.
    pub sidebar_delta: f32,
    /// The Appearance box's width; `None` lets the column fill the card.
    pub chat_width: Option<f32>,
    pub motion: MotionSpeed,
    /// Settings › Appearance › Film grain: the noise over the window and the cards.
    pub grain: bool,
    /// Settings › Appearance › Background dots: the window's dot grid.
    pub dots: bool,
    /// Settings › Appearance › Composer: Compact keeps the empty prompt on one row.
    pub compact_composer: bool,
    /// The colours Settings › Appearance built: another theme, a custom one or a diff pair. `None` draws Milagre
    /// Blue from [`super::colors`].
    pub themes: Option<&'static ThemePair>,
}

impl Default for Appearance {
    fn default() -> Self {
        Appearance {
            mode: ColorMode::System,
            ui_font: None,
            mono_font: None,
            chat_size: CHAT_TEXT.size,
            code_size: CODE_TEXT.size,
            sidebar_delta: 0.0,
            chat_width: Some(DEFAULT_CHAT_WIDTH),
            motion: MotionSpeed::Normal,
            grain: true,
            dots: true,
            compact_composer: false,
            themes: None,
        }
    }
}

impl Appearance {
    /// The scheme to draw: the mode's, or the system's when it follows the system.
    pub fn scheme(&self, system_dark: bool) -> Scheme {
        match self.mode {
            ColorMode::Light => Scheme::Light,
            ColorMode::Dark => Scheme::Dark,
            ColorMode::System if system_dark => Scheme::Dark,
            ColorMode::System => Scheme::Light,
        }
    }

    /// A chrome step in the chosen UI font.
    pub fn ui(&self, style: TextStyle) -> TextStyle {
        match self.ui_font {
            Some(name) => style.family(Family::Named(name)),
            None => style,
        }
    }

    /// A sidebar step: the chrome step moved by the sidebar delta.
    pub fn sidebar(&self, style: TextStyle) -> TextStyle {
        self.ui(if self.sidebar_delta == 0.0 { style } else { resize(style, self.sidebar_delta) })
    }

    /// Chat text at the chosen size, keeping the 1.6 line height.
    pub fn chat(&self) -> TextStyle {
        self.ui(TextStyle { size: self.chat_size, line_height: self.chat_size * 1.6, ..CHAT_TEXT })
    }

    /// Code at the chosen size and font, keeping the 1.5 line height.
    pub fn code(&self) -> TextStyle {
        let style = TextStyle { size: self.code_size, line_height: self.code_size * 1.5, ..CODE_TEXT };
        match self.mono_font {
            Some(name) => style.family(Family::Named(name)),
            None => style,
        }
    }

    /// The left padding of the Chat column's box in a Chat area `area` wide (`.chat-column`): 36 while the area is
    /// narrower than the chosen width, easing to 12 as it widens; the right padding is always [`COLUMN_PAD`].
    pub fn column_inset(&self, area: f32) -> f32 {
        let column = self.chat_width.unwrap_or(area);
        (36.0 - (area - column) / 2.0).clamp(COLUMN_PAD, 36.0)
    }

    /// The Chat column's width inside a card `card_width` wide.
    pub fn column_width(&self, card_width: f32) -> f32 {
        match self.chat_width {
            Some(width) => (width - 2.0 * COLUMN_PAD).max(MIN_COLUMN).min(card_width),
            None => card_width,
        }
    }
}
