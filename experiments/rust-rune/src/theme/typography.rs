//! DESIGN.md "Type": the system UI font (SF Pro) for chrome and Chat text, the system's monospaced UI font (SF Mono)
//! for code, weights 500 and 600 only (bold draws as 600), and the desktop body's `cv11` and `ss01` features.
//!
//! The steps are `const` at the default sizes; the Chat, code and sidebar steps also come through
//! [`super::Appearance`], which moves them with the user's Appearance settings.

use rune::{Family, TextStyle};

/// The family name Rune resolves to the platform UI font (`rune-text`'s `system_family`): SF Pro on macOS.
pub const SYSTEM_UI: &str = "System Font";
/// The CSS list the app's mono slot uses: `ui-monospace` is [`Family::SystemMono`], SF Mono on macOS.
pub const SYSTEM_MONO: &str = "ui-monospace";
/// `font-feature-settings: "cv11", "ss01"` on the desktop's `body`.
pub const UI_FEATURES: &str = "'cv11' 1, 'ss01' 1";
/// `tabular-nums` with the UI font's own features.
pub const UI_TABULAR: &str = "'cv11' 1, 'ss01' 1, 'tnum' 1";

pub const REGULAR: f32 = 400.0;
pub const MEDIUM: f32 = 500.0;
pub const SEMIBOLD: f32 = 600.0;

const fn ui(size: f32, line: f32, weight: f32) -> TextStyle {
    TextStyle::new(size, weight).lh(line).features(UI_FEATURES)
}

pub const TEXT_26: TextStyle = ui(26.0, 32.0, SEMIBOLD);
pub const TEXT_22: TextStyle = ui(22.0, 28.0, SEMIBOLD).tracking(-0.44);
pub const TEXT_17: TextStyle = ui(17.0, 24.0, SEMIBOLD);
pub const TEXT_15: TextStyle = ui(15.0, 20.0, MEDIUM);
pub const TEXT_14: TextStyle = ui(14.0, 20.0, MEDIUM);
pub const TEXT_13: TextStyle = ui(13.0, 18.0, MEDIUM);
pub const TEXT_12: TextStyle = ui(12.0, 16.0, MEDIUM);
pub const TEXT_11: TextStyle = ui(11.0, 16.0, MEDIUM);
pub const TEXT_10: TextStyle = ui(10.0, 14.0, MEDIUM);
/// Chat text at the default size: 14 on 22.4 (`--chat-line-height: 1.6`).
pub const CHAT_TEXT: TextStyle = ui(14.0, 22.4, REGULAR);
/// Code at the default size: 12 on 18.
pub const CODE_TEXT: TextStyle = TextStyle::new(12.0, REGULAR).lh(18.0).family(Family::SystemMono);

/// The same step in another weight.
pub const fn weight(style: TextStyle, weight: f32) -> TextStyle {
    TextStyle { weight, ..style }
}

/// The same step `delta` points larger or smaller, its line box moved by the same amount.
pub fn resize(style: TextStyle, delta: f32) -> TextStyle {
    let size = (style.size + delta).max(8.0);
    TextStyle { size, line_height: style.line_px() + size - style.size, ..style }
}
