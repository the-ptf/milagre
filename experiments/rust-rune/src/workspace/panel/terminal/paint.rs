//! A Terminal's screen as Rune's [`grid`] rows: the theme's colours (`terminalTheme` in `terminal-sessions.ts`: the
//! 16 ANSI colours, `ink` text, `--cursor` with `surface` under it, `--selection`, a transparent background over the
//! card's surface), the cell size xterm.js measures for the code font at `codeSize + 0.5` and line height 1.2, and
//! each row's text, colour runs, backgrounds, selection, cursor and links.

use std::cell::RefCell;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::rc::Rc;

use alacritty_terminal::grid::Dimensions;
use alacritty_terminal::index::{Column, Line, Point};
use alacritty_terminal::term::cell::{Cell, Flags};
use alacritty_terminal::term::color::Colors;
use alacritty_terminal::vte::ansi::{Color as AnsiColor, CursorShape, NamedColor, Rgb};
use rune::color::{Color, srgb_decode};
use rune::{GridRow, Shape, Span, TextStyle};

use super::emulator::Emulator;
use crate::theme::{Look, Theme};

/// xterm.js's `lineHeight` in `terminal-sessions.ts`.
const LINE_HEIGHT: f32 = 1.2;
/// xterm.js's `fontWeightBold`.
const BOLD: f32 = 700.0;
/// How much a dim (SGR 2) foreground keeps (xterm.js's `DIM_OPACITY`).
const DIM: f32 = 0.5;

/// The font and cell size of every Terminal.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Metrics {
    pub style: TextStyle,
    pub cell: [f32; 2],
}

/// The code font one half point larger (`codeFontSize`), its `W` as the cell's width and its ascent and descent
/// times 1.2, on half points, as the cell's height.
pub fn metrics(look: Look) -> Metrics {
    let code = look.ap.code();
    let size = code.size + 0.5;
    let base = TextStyle { size, line_height: 0.0, ..code };
    let width = Some(rune::text::advance("W", base)).filter(|w| *w > 0.0).unwrap_or(size * 0.6);
    let extent = rune::text::primary_extents(base).map(|(ascent, descent)| ascent + descent).filter(|e| *e > 0.0).unwrap_or(1.2);
    let height = ((extent * size).round() * LINE_HEIGHT * 2.0).floor() / 2.0;
    Metrics { style: TextStyle { line_height: height, ..base }, cell: [width, height] }
}

/// The colours one Terminal paints with.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Palette {
    pub ansi: [Color; 16],
    pub foreground: Color,
    pub background: Color,
    pub cursor: Color,
    pub cursor_accent: Color,
    pub selection: Color,
}

impl Palette {
    pub fn of(t: &Theme) -> Palette {
        Palette {
            ansi: t.terminal.ansi,
            foreground: t.ink,
            background: t.surface,
            cursor: t.terminal.cursor,
            cursor_accent: t.surface,
            selection: t.terminal.selection,
        }
    }

    fn resolve(&self, color: AnsiColor, overrides: &Colors) -> Color {
        match color {
            AnsiColor::Spec(rgb) => linear(rgb),
            AnsiColor::Indexed(index) => match overrides[usize::from(index)] {
                Some(rgb) => linear(rgb),
                None if index < 16 => self.ansi[usize::from(index)],
                None => linear(xterm_256(index)),
            },
            AnsiColor::Named(named) => self.named(named, overrides),
        }
    }

    fn named(&self, named: NamedColor, overrides: &Colors) -> Color {
        let index = named as usize;
        if let Some(rgb) = overrides[index] {
            return linear(rgb);
        }
        match named {
            NamedColor::Foreground | NamedColor::BrightForeground => self.foreground,
            NamedColor::Background => self.background,
            NamedColor::Cursor => self.cursor,
            NamedColor::DimForeground => self.foreground.alpha(self.foreground.a * DIM),
            _ if (NamedColor::DimBlack as usize..=NamedColor::DimWhite as usize).contains(&index) => {
                let base = self.ansi[index - NamedColor::DimBlack as usize];
                base.alpha(base.a * DIM)
            }
            _ if index < 16 => self.ansi[index],
            _ => self.foreground,
        }
    }

    /// The foreground and (when not the default) background a cell paints, after bold-as-bright, inverse, dim and
    /// hidden.
    pub fn cell(&self, cell: &Cell, overrides: &Colors) -> (Color, Option<Color>) {
        let flags = cell.flags;
        let bold = flags.contains(Flags::BOLD);
        let fg = match cell.fg {
            AnsiColor::Named(named) if bold && (named as usize) < 8 => AnsiColor::Indexed(named as u8 + 8),
            AnsiColor::Indexed(index) if bold && index < 8 => AnsiColor::Indexed(index + 8),
            other => other,
        };
        let mut fg = self.resolve(fg, overrides);
        let mut bg = match cell.bg {
            AnsiColor::Named(NamedColor::Background) => None,
            other => Some(self.resolve(other, overrides)),
        };
        if flags.contains(Flags::INVERSE) {
            let under = bg.unwrap_or(self.background);
            bg = Some(fg);
            fg = under;
        }
        if flags.contains(Flags::DIM) {
            fg = fg.alpha(fg.a * DIM);
        }
        if flags.contains(Flags::HIDDEN) {
            fg = Color::TRANSPARENT;
        }
        (fg, bg)
    }
}

fn linear(Rgb { r, g, b }: Rgb) -> Color {
    let c = |v: u8| srgb_decode(f32::from(v) / 255.0);
    Color { r: c(r), g: c(g), b: c(b), a: 1.0 }
}

/// xterm's colours 16 to 255: a 6x6x6 cube (levels 0, 95, 135, 175, 215, 255), then 24 greys from 8 to 238.
pub fn xterm_256(index: u8) -> Rgb {
    const LEVELS: [u8; 6] = [0, 95, 135, 175, 215, 255];
    match index {
        0..=15 => Rgb { r: 0, g: 0, b: 0 },
        16..=231 => {
            let i = usize::from(index - 16);
            Rgb { r: LEVELS[i / 36], g: LEVELS[i / 6 % 6], b: LEVELS[i % 6] }
        }
        _ => {
            let grey = 8 + 10 * (index - 232);
            Rgb { r: grey, g: grey, b: grey }
        }
    }
}

/// How the cursor shows.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Caret {
    /// The Terminal has keyboard focus: a solid cursor (blinking); otherwise an outline.
    pub focused: bool,
    /// The blink's visible half.
    pub on: bool,
}

/// The rows the screen shows, each reused from `cache` while it is unchanged, and the cursor's cell for screen
/// readers.
pub fn rows(
    emulator: &Emulator,
    palette: &Palette,
    metrics: &Metrics,
    caret: Caret,
    hovered: Option<&str>,
    cache: &RefCell<Vec<(u64, Rc<GridRow>)>>,
) -> (Vec<Rc<GridRow>>, Option<(u16, u16)>) {
    let term = emulator.term();
    let content = term.renderable_content();
    let offset = content.display_offset as i32;
    let screen = term.screen_lines();
    let cursor_row = content.cursor.point.line.0 + offset;
    let cursor = (content.cursor.shape != CursorShape::Hidden && (0..screen as i32).contains(&cursor_row)).then_some((
        content.cursor.point.column.0 as u16,
        cursor_row as u16,
        content.cursor.shape,
    ));
    let row = Row { emulator, palette, metrics, caret, hovered, selection: content.selection, colors: content.colors };
    let mut cache = cache.borrow_mut();
    cache.resize_with(screen, || (u64::MAX, Rc::new(GridRow::new("", Vec::new(), metrics.style))));
    let rows = (0..screen)
        .map(|r| {
            let shown = cursor.filter(|(_, row, _)| usize::from(*row) == r).map(|(col, _, shape)| (col, shape));
            let key = row.key(r as i32 - offset, shown);
            if cache[r].0 != key {
                cache[r] = (key, Rc::new(row.build(r as i32 - offset, shown)));
            }
            cache[r].1.clone()
        })
        .collect();
    (rows, cursor.map(|(col, row, _)| (col, row)))
}

struct Row<'a> {
    emulator: &'a Emulator,
    palette: &'a Palette,
    metrics: &'a Metrics,
    caret: Caret,
    hovered: Option<&'a str>,
    selection: Option<alacritty_terminal::selection::SelectionRange>,
    colors: &'a Colors,
}

impl Row<'_> {
    fn cells(&self, line: i32) -> impl Iterator<Item = (Point, &Cell)> {
        let grid = self.emulator.term().grid();
        (0..grid.columns()).map(move |col| {
            let point = Point::new(Line(line), Column(col));
            (point, &grid[point])
        })
    }

    fn key(&self, line: i32, cursor: Option<(u16, CursorShape)>) -> u64 {
        let mut hash = DefaultHasher::new();
        for (point, cell) in self.cells(line) {
            cell.c.hash(&mut hash);
            cell.flags.bits().hash(&mut hash);
            cell.zerowidth().hash(&mut hash);
            let (fg, bg) = self.palette.cell(cell, self.colors);
            fg.hash(&mut hash);
            bg.hash(&mut hash);
            self.selection.is_some_and(|s| s.contains(point)).hash(&mut hash);
            cell.hyperlink().map(|link| self.hovered == Some(link.uri())).hash(&mut hash);
        }
        cursor.map(|(col, shape)| (col, shape as u8, self.caret.focused, self.caret.on)).hash(&mut hash);
        self.palette.selection.hash(&mut hash);
        self.palette.cursor.hash(&mut hash);
        self.metrics.cell.map(f32::to_bits).hash(&mut hash);
        self.metrics.style.size.to_bits().hash(&mut hash);
        hash.finish()
    }

    fn build(&self, line: i32, cursor: Option<(u16, CursorShape)>) -> GridRow {
        let [cw, ch] = self.metrics.cell;
        let solid = cursor.filter(|(_, shape)| *shape == CursorShape::Block && self.caret.focused && self.caret.on).map(|(col, _)| col);
        let mut text = String::new();
        let mut spans: Vec<(Span, Color)> = Vec::new();
        let mut pinned = Vec::new();
        let mut fills: Vec<(u16, u16, Color)> = Vec::new();
        let mut selected: Vec<(u16, u16)> = Vec::new();
        let mut over = Shape::new();
        let mut wraps = false;
        for (point, cell) in self.cells(line) {
            let col = point.column.0 as u16;
            let flags = cell.flags;
            wraps = flags.contains(Flags::WRAPLINE);
            let (mut fg, mut bg) = self.palette.cell(cell, self.colors);
            if solid == Some(col) {
                bg = Some(self.palette.cursor);
                fg = self.palette.cursor_accent;
            }
            if let Some(bg) = bg {
                push_run(&mut fills, col, bg);
            }
            if self.selection.is_some_and(|s| s.contains(point)) {
                match selected.last_mut() {
                    Some((_, end)) if *end == col => *end = col + 1,
                    _ => selected.push((col, col + 1)),
                }
            }
            if flags.contains(Flags::WIDE_CHAR_SPACER) {
                text.push(' ');
                continue;
            }
            let link = cell.hyperlink().is_some_and(|link| self.hovered == Some(link.uri()));
            let underline = (flags.intersects(Flags::ALL_UNDERLINES) || link).then_some(fg);
            let bold = flags.contains(Flags::BOLD);
            let italic = flags.contains(Flags::ITALIC);
            let at = text.len();
            let glyph = if cell.c == '\0' || flags.contains(Flags::HIDDEN) { ' ' } else { cell.c };
            match cell.zerowidth() {
                None if glyph.is_ascii() => text.push(glyph),
                marks => {
                    text.push(' ');
                    let mut shown = glyph.to_string();
                    shown.extend(marks.unwrap_or_default());
                    let width = if flags.contains(Flags::WIDE_CHAR) { 2 } else { 1 };
                    let style = TextStyle { weight: if bold { BOLD } else { self.metrics.style.weight }, italic, ..self.metrics.style };
                    pinned.push((col, width, shown, style, fg));
                }
            }
            let mut span = Span::new(at, at + 1).color(fg);
            if bold {
                span = span.weight(BOLD);
            }
            if italic {
                span = span.italic();
            }
            if let Some(color) = underline {
                span = span.underline(color);
            }
            match spans.last_mut() {
                Some((last, _)) if last.end as usize == at && same_style(last, &span) => last.end = span.end,
                _ => spans.push((span, fg)),
            }
            if flags.contains(Flags::STRIKEOUT) {
                let x = f32::from(col) * cw;
                over = over.rect([x, (ch / 2.0).floor(), cw, 1.0], fg);
            }
        }
        if let Some((col, shape)) = cursor {
            over = self.cursor_shape(over, col, shape);
        }
        let mut row = GridRow::new(text, spans.into_iter().map(|(span, _)| span).collect(), self.metrics.style).wraps(wraps);
        for (start, end, color) in fills {
            row = row.fill(start, end, color);
        }
        for (start, end) in selected {
            row = row.fill(start, end, self.palette.selection);
        }
        for (col, width, shown, style, color) in pinned {
            row = row.cell(col, width, shown, style, color);
        }
        row.shape(over)
    }

    fn cursor_shape(&self, over: Shape, col: u16, shape: CursorShape) -> Shape {
        let [cw, ch] = self.metrics.cell;
        let x = f32::from(col) * cw;
        let color = self.palette.cursor;
        if !self.caret.focused {
            return over
                .rect([x, 0.0, cw, 1.0], color)
                .rect([x, ch - 1.0, cw, 1.0], color)
                .rect([x, 0.0, 1.0, ch], color)
                .rect([x + cw - 1.0, 0.0, 1.0, ch], color);
        }
        if !self.caret.on {
            return over;
        }
        match shape {
            CursorShape::Beam => over.rect([x, 0.0, 1.0, ch], color),
            CursorShape::Underline => over.rect([x, ch - 1.0, cw, 1.0], color),
            CursorShape::HollowBlock => over
                .rect([x, 0.0, cw, 1.0], color)
                .rect([x, ch - 1.0, cw, 1.0], color)
                .rect([x, 0.0, 1.0, ch], color)
                .rect([x + cw - 1.0, 0.0, 1.0, ch], color),
            _ => over,
        }
    }
}

fn same_style(a: &Span, b: &Span) -> bool {
    a.color == b.color && a.weight == b.weight && a.italic == b.italic && a.underline == b.underline
}

fn push_run(runs: &mut Vec<(u16, u16, Color)>, col: u16, color: Color) {
    match runs.last_mut() {
        Some((_, end, last)) if *end == col && *last == color => *end = col + 1,
        _ => runs.push((col, col + 1, color)),
    }
}
