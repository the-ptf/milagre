//! Milagre's visual tokens for Rune, from DESIGN.md: colours ([`colors`]), type ([`typography`]), shape and density
//! ([`metrics`]), elevation ([`elevation`]), the user's Appearance settings ([`appearance`]) and the rune-kit bridge
//! ([`kit()`]).
//!
//! Views never write a hex value or a font size: they take a [`Look`] (the scheme's [`Theme`] plus the
//! [`Appearance`]) and read tokens from it. `Look` is `Copy` and its theme is `'static`, so closures for virtual
//! rows and handlers capture it freely.

pub mod appearance;
pub mod colors;
pub mod elevation;
pub mod kit;
pub mod metrics;
pub mod typography;

#[cfg(test)]
mod tests;

pub use appearance::{Appearance, ColorMode, MotionSpeed};
pub use colors::{Scheme, Theme};
pub use kit::kit;

use rune::TextStyle;

/// What a view draws with: the scheme's colours and the user's Appearance.
#[derive(Clone, Copy, Debug)]
pub struct Look {
    pub t: &'static Theme,
    pub ap: Appearance,
}

impl Look {
    pub fn new(ap: Appearance, system_dark: bool) -> Look {
        let scheme = ap.scheme(system_dark);
        Look { t: ap.themes.map_or_else(|| Theme::for_scheme(scheme), |pair| pair.get(scheme)), ap }
    }

    pub fn dark(&self) -> bool {
        self.t.is_dark()
    }

    /// Changes whenever the look does: its theme and every choice in Appearance but the theme pair it came from.
    pub fn stamp(&self) -> u64 {
        let mut hasher = std::hash::DefaultHasher::new();
        std::hash::Hash::hash(&(std::ptr::from_ref(self.t) as usize, format!("{:?}", Appearance { themes: None, ..self.ap })), &mut hasher);
        std::hash::Hasher::finish(&hasher)
    }

    /// A chrome text step in the chosen UI font.
    pub fn ui(&self, style: TextStyle) -> TextStyle {
        self.ap.ui(style)
    }

    /// A sidebar text step, moved by the sidebar size.
    pub fn sidebar(&self, style: TextStyle) -> TextStyle {
        self.ap.sidebar(style)
    }
}
