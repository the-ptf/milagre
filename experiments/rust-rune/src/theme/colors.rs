//! Milagre Blue's colour tokens (DESIGN.md "Colour": Surfaces, Ink, Accent, Status, Ultracode, Diff), with the
//! code and Terminal colours of `palettes/milagre.ts`.
//!
//! The tables keep DESIGN.md's hex strings as written, alpha included, so they diff against the document by eye.
//! Rune colours are linear sRGB built at run time ([`rune::color::hex`] is not `const`), so [`Theme::dark`] and
//! [`Theme::light`] parse their table once and hand out a `&'static Theme`.

use std::sync::LazyLock;

use rune::Color;

/// Light or dark: which column of DESIGN.md's tables a [`Theme`] holds.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Scheme {
    Light,
    Dark,
}

/// One scheme's tokens as DESIGN.md writes them.
pub struct HexTable {
    pub page: &'static str,
    pub canvas: &'static str,
    pub surface: &'static str,
    pub inset: &'static str,
    pub field: &'static str,
    pub hover: &'static str,
    pub hover2: &'static str,
    pub line: &'static str,
    pub line_strong: &'static str,
    pub ink: &'static str,
    pub ink2: &'static str,
    pub ink3: &'static str,
    pub ink4: &'static str,
    pub on_ink: &'static str,
    pub scrim: &'static str,
    pub dots: &'static str,
    pub accent: &'static str,
    pub accent_ink: &'static str,
    pub accent_tint: &'static str,
    pub on_accent: &'static str,
    pub green: &'static str,
    pub green_ink: &'static str,
    pub green_tint: &'static str,
    pub on_green: &'static str,
    pub orange: &'static str,
    pub orange_ink: &'static str,
    pub orange_tint: &'static str,
    pub on_orange: &'static str,
    pub red: &'static str,
    pub red_ink: &'static str,
    pub red_tint: &'static str,
    pub on_red: &'static str,
    pub purple: &'static str,
    pub purple_ink: &'static str,
    pub purple_tint: &'static str,
    pub diff_add: &'static str,
    pub diff_add_word: &'static str,
    pub diff_remove: &'static str,
    pub diff_remove_word: &'static str,
    pub syntax: [&'static str; 11],
    pub ansi: [&'static str; 16],
    pub cursor: &'static str,
    pub selection: &'static str,
}

/// Milagre Blue, dark column.
pub const DARK: HexTable = HexTable {
    page: "#0d1624",
    canvas: "#111b29",
    surface: "#172232",
    inset: "#121c2b",
    field: "#212c3c",
    hover: "#e9eff70d",
    hover2: "#e9eff717",
    line: "#273242",
    line_strong: "#303b4a",
    ink: "#e9eff7",
    ink2: "#abb2bd",
    ink3: "#939ca9",
    ink4: "#646c79",
    on_ink: "#172232",
    scrim: "#00000066",
    dots: "#273242",
    accent: "#3e9afd",
    accent_ink: "#80b9fd",
    accent_tint: "#3e9afd29",
    on_accent: "#0d1624",
    green: "#3cbb72",
    green_ink: "#3cbb72",
    green_tint: "#3cbb7224",
    on_green: "#0d1624",
    orange: "#f68f3c",
    orange_ink: "#f68f3c",
    orange_tint: "#f68f3c24",
    on_orange: "#0d1624",
    red: "#ee5c61",
    red_ink: "#fd696d",
    red_tint: "#ee5c6124",
    on_red: "#0d1624",
    purple: "#ad46ff",
    purple_ink: "#d0a3ff",
    purple_tint: "#ad46ff2e",
    diff_add: "#3cbb721f",
    diff_add_word: "#3cbb724d",
    diff_remove: "#ee5c611f",
    diff_remove_word: "#ee5c614d",
    syntax: ["#e1e4e8", "#8b949e", "#f97583", "#9ecbff", "#79b8ff", "#b392f0", "#79b8ff", "#85e89d", "#79b8ff", "#f97583", "#e1e4e8"],
    ansi: [
        "#484f58", "#ff7b72", "#3fb950", "#d29922", "#58a6ff", "#bc8cff", "#39c5cf", "#b1bac4", "#6e7681", "#ffa198", "#56d364", "#e3b341",
        "#79c0ff", "#d2a8ff", "#56d4dd", "#ffffff",
    ],
    cursor: "#e9eff7",
    selection: "#3e9afd4d",
};

/// Milagre Blue, light column.
pub const LIGHT: HexTable = HexTable {
    page: "#f4f9fe",
    canvas: "#e9f1fa",
    surface: "#ffffff",
    inset: "#f9fcff",
    field: "#e8edf2",
    hover: "#1c222b0f",
    hover2: "#1c222b1a",
    line: "#edeeee",
    line_strong: "#e0e1e3",
    ink: "#1c222b",
    ink2: "#4b515a",
    ink3: "#60656d",
    ink4: "#8c929a",
    on_ink: "#ffffff",
    scrim: "#00000033",
    dots: "#e0e1e3",
    accent: "#007df3",
    accent_ink: "#0068cd",
    accent_tint: "#e3f0fe",
    on_accent: "#ffffff",
    green: "#199a4d",
    green_ink: "#00792e",
    green_tint: "#e5f2ef",
    on_green: "#ffffff",
    orange: "#ef720d",
    orange_ink: "#ba4100",
    orange_tint: "#f5efee",
    on_orange: "#ffffff",
    red: "#e3474c",
    red_ink: "#c62935",
    red_tint: "#f5ecef",
    on_red: "#ffffff",
    purple: "#ad46ff",
    purple_ink: "#8e2bdc",
    purple_tint: "#f6edff",
    diff_add: "#ddeee8",
    diff_add_word: "#bbddc8",
    diff_remove: "#f6e9ec",
    diff_remove_word: "#f7cecf",
    syntax: ["#24292e", "#6a737d", "#d73a49", "#032f62", "#005cc5", "#6f42c1", "#005cc5", "#22863a", "#005cc5", "#d73a49", "#24292e"],
    ansi: [
        "#24292f", "#cf222e", "#116329", "#7d4e00", "#0969da", "#8250df", "#1b7c83", "#6e7781", "#57606a", "#a40e26", "#1a7f37", "#633c01",
        "#218bff", "#a475f9", "#3192aa", "#8c959f",
    ],
    cursor: "#1c222b",
    selection: "#007df34d",
};

/// A theme's syntax colours (`ThemePalette.syntax`, kinds in `file-syntax.mjs`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SyntaxColors {
    pub plain: Color,
    pub comment: Color,
    pub keyword: Color,
    pub string: Color,
    pub number: Color,
    pub function: Color,
    pub type_: Color,
    pub tag: Color,
    pub property: Color,
    pub operator: Color,
    pub punctuation: Color,
}

/// The Terminal's 16 ANSI colours in xterm order, its cursor and its selection wash.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TerminalColors {
    pub ansi: [Color; 16],
    pub cursor: Color,
    pub selection: Color,
}

/// One scheme's colour tokens. Field names are DESIGN.md's in snake case (`hover-2` is `hover2`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Theme {
    pub scheme: Scheme,
    pub page: Color,
    pub canvas: Color,
    pub surface: Color,
    pub inset: Color,
    pub field: Color,
    pub hover: Color,
    pub hover2: Color,
    pub line: Color,
    pub line_strong: Color,
    pub ink: Color,
    pub ink2: Color,
    pub ink3: Color,
    pub ink4: Color,
    pub on_ink: Color,
    pub scrim: Color,
    /// The window background's dot grid: `line-strong` in light, `line` in dark (`DotBackground`).
    pub dots: Color,
    /// The lightbox and the camera: black and white in every theme.
    pub media: Color,
    pub on_media: Color,
    pub on_media_2: Color,
    pub on_media_tint: Color,
    /// A page that stays white: HTML artifacts, QR codes, design thumbnails.
    pub paper: Color,
    pub accent: Color,
    pub accent_ink: Color,
    pub accent_tint: Color,
    pub on_accent: Color,
    pub green: Color,
    pub green_ink: Color,
    pub green_tint: Color,
    pub on_green: Color,
    pub orange: Color,
    pub orange_ink: Color,
    pub orange_tint: Color,
    pub on_orange: Color,
    pub red: Color,
    pub red_ink: Color,
    pub red_tint: Color,
    pub on_red: Color,
    pub purple: Color,
    pub purple_ink: Color,
    pub purple_tint: Color,
    pub diff_add: Color,
    pub diff_add_word: Color,
    pub diff_remove: Color,
    pub diff_remove_word: Color,
    pub code_bg: Color,
    pub code_border: Color,
    pub syntax: SyntaxColors,
    pub terminal: TerminalColors,
}

/// Parses one of the tables' hex strings. The tables are checked by `theme::tests`, so a bad literal fails a test.
pub fn color(hex: &str) -> Color {
    rune::color::hex(hex).unwrap_or_else(|| panic!("{hex} is not #rgb, #rrggbb or #rrggbbaa"))
}

/// The sample Projects' avatars in Settings' choice-card previews (`ChatDisplayChoices.tsx` `AVATARS`), the same in
/// every theme.
pub const SAMPLE_AVATARS: [&str; 3] = ["#565f89", "#9e7b5a", "#bb9af7"];

static DARK_THEME: LazyLock<Theme> = LazyLock::new(|| Theme::from_table(Scheme::Dark, &DARK));
static LIGHT_THEME: LazyLock<Theme> = LazyLock::new(|| Theme::from_table(Scheme::Light, &LIGHT));

impl Theme {
    pub fn dark() -> &'static Theme {
        &DARK_THEME
    }

    pub fn light() -> &'static Theme {
        &LIGHT_THEME
    }

    pub fn for_scheme(scheme: Scheme) -> &'static Theme {
        match scheme {
            Scheme::Dark => Self::dark(),
            Scheme::Light => Self::light(),
        }
    }

    pub fn is_dark(&self) -> bool {
        self.scheme == Scheme::Dark
    }

    /// A segmented control's chosen segment: `surface`, or in dark `field` 86% mixed with `ink` in OKLab, so it
    /// lifts off the track (`Segmented.tsx`).
    pub fn segment_on(&self) -> Color {
        if !self.is_dark() {
            return self.surface;
        }
        let (a, b) = (self.field.to_oklab(), self.ink.to_oklab());
        let lerp = |i: usize| a[i] + (b[i] - a[i]) * 0.14;
        Color::from_oklab([lerp(0), lerp(1), lerp(2), lerp(3)])
    }

    pub fn from_table(scheme: Scheme, h: &HexTable) -> Theme {
        let s = h.syntax.map(color);
        Theme {
            scheme,
            page: color(h.page),
            canvas: color(h.canvas),
            surface: color(h.surface),
            inset: color(h.inset),
            field: color(h.field),
            hover: color(h.hover),
            hover2: color(h.hover2),
            line: color(h.line),
            line_strong: color(h.line_strong),
            ink: color(h.ink),
            ink2: color(h.ink2),
            ink3: color(h.ink3),
            ink4: color(h.ink4),
            on_ink: color(h.on_ink),
            scrim: color(h.scrim),
            dots: color(h.dots),
            media: Color::BLACK,
            on_media: Color::WHITE,
            on_media_2: Color::WHITE.alpha(0.8),
            on_media_tint: Color::WHITE.alpha(0.15),
            paper: Color::WHITE,
            accent: color(h.accent),
            accent_ink: color(h.accent_ink),
            accent_tint: color(h.accent_tint),
            on_accent: color(h.on_accent),
            green: color(h.green),
            green_ink: color(h.green_ink),
            green_tint: color(h.green_tint),
            on_green: color(h.on_green),
            orange: color(h.orange),
            orange_ink: color(h.orange_ink),
            orange_tint: color(h.orange_tint),
            on_orange: color(h.on_orange),
            red: color(h.red),
            red_ink: color(h.red_ink),
            red_tint: color(h.red_tint),
            on_red: color(h.on_red),
            purple: color(h.purple),
            purple_ink: color(h.purple_ink),
            purple_tint: color(h.purple_tint),
            diff_add: color(h.diff_add),
            diff_add_word: color(h.diff_add_word),
            diff_remove: color(h.diff_remove),
            diff_remove_word: color(h.diff_remove_word),
            code_bg: color(h.inset),
            code_border: color(h.line),
            syntax: SyntaxColors {
                plain: s[0],
                comment: s[1],
                keyword: s[2],
                string: s[3],
                number: s[4],
                function: s[5],
                type_: s[6],
                tag: s[7],
                property: s[8],
                operator: s[9],
                punctuation: s[10],
            },
            terminal: TerminalColors { ansi: h.ansi.map(color), cursor: color(h.cursor), selection: color(h.selection) },
        }
    }
}
