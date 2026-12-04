//! One Terminal's screen: an `alacritty_terminal` [`Term`] (grid, scrollback, VT parser) fed with what the host's
//! PTY printed, as main's xterm.js is. The replies the emulator owes the program (cursor position, device
//! attributes) are kept for the client to send, as xterm's `onData` sends them.

use std::sync::{Arc, Mutex};

use alacritty_terminal::event::{Event, EventListener};
use alacritty_terminal::grid::{Dimensions, Scroll};
use alacritty_terminal::index::{Column, Line, Point, Side};
use alacritty_terminal::selection::{Selection, SelectionType};
use alacritty_terminal::term::{Config, Term, TermMode};
use alacritty_terminal::vte::ansi::Processor;

/// xterm.js's `scrollback` in `terminal-sessions.ts`.
pub const SCROLLBACK: usize = 10_000;

/// A grid size in cells.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Size {
    pub cols: u16,
    pub rows: u16,
}

impl Dimensions for Size {
    fn total_lines(&self) -> usize {
        usize::from(self.rows)
    }

    fn screen_lines(&self) -> usize {
        usize::from(self.rows)
    }

    fn columns(&self) -> usize {
        usize::from(self.cols)
    }
}

/// What the emulator writes back to the program.
#[derive(Clone, Default)]
pub struct Replies(Arc<Mutex<Vec<String>>>);

impl EventListener for Replies {
    fn send_event(&self, event: Event) {
        if let Event::PtyWrite(text) = event {
            self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).push(text);
        }
    }
}

/// How a press selects: by character, by word (double click) or by line (triple click).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Pick {
    Cell,
    Word,
    Line,
}

pub struct Emulator {
    term: Term<Replies>,
    parser: Processor,
    replies: Replies,
    /// Bumped by every change the screen shows, so the view rebuilds only rows that changed.
    pub generation: u64,
}

fn config() -> Config {
    Config { scrolling_history: SCROLLBACK, ..Config::default() }
}

impl Emulator {
    pub fn new(size: Size) -> Emulator {
        let replies = Replies::default();
        Emulator { term: Term::new(config(), &size, replies.clone()), parser: Processor::new(), replies, generation: 0 }
    }

    pub fn term(&self) -> &Term<Replies> {
        &self.term
    }

    pub fn size(&self) -> Size {
        Size { cols: self.term.columns() as u16, rows: self.term.screen_lines() as u16 }
    }

    pub fn mode(&self) -> TermMode {
        *self.term.mode()
    }

    /// Parses what the program printed.
    pub fn feed(&mut self, data: &str) {
        if data.is_empty() {
            return;
        }
        self.parser.advance(&mut self.term, data.as_bytes());
        self.generation += 1;
    }

    /// Clears everything, scrollback included, then parses `data` (`term.reset()` and a write).
    pub fn reset(&mut self, data: &str) {
        let size = self.size();
        self.term = Term::new(config(), &size, self.replies.clone());
        self.parser = Processor::new();
        self.generation += 1;
        self.feed(data);
    }

    /// What the emulator owes the program since the last call.
    pub fn take_replies(&mut self) -> Vec<String> {
        std::mem::take(&mut *self.replies.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner()))
    }

    /// Reflows to `size`; whether it changed.
    pub fn resize(&mut self, size: Size) -> bool {
        let size = Size { cols: size.cols.max(2), rows: size.rows.max(1) };
        if size == self.size() {
            return false;
        }
        self.term.resize(size);
        self.generation += 1;
        true
    }

    /// Scrolls the view `lines` into the scrollback (up when positive).
    pub fn scroll(&mut self, lines: i32) {
        if lines != 0 {
            self.term.scroll_display(Scroll::Delta(lines));
            self.generation += 1;
        }
    }

    pub fn scroll_to_bottom(&mut self) {
        if self.term.grid().display_offset() != 0 {
            self.term.scroll_display(Scroll::Bottom);
            self.generation += 1;
        }
    }

    pub fn display_offset(&self) -> usize {
        self.term.grid().display_offset()
    }

    /// Lines in the scrollback above the screen.
    pub fn history(&self) -> usize {
        self.term.grid().history_size()
    }

    /// The grid point under the view's cell (`col`, `row`).
    pub fn point(&self, col: u16, row: u16) -> Point {
        let line = i32::from(row) - self.display_offset() as i32;
        Point::new(Line(line), Column(usize::from(col).min(self.term.columns().saturating_sub(1))))
    }

    /// Starts a selection at the view's cell, on its `side`.
    pub fn select(&mut self, col: u16, row: u16, side: Side, pick: Pick) {
        let kind = match pick {
            Pick::Cell => SelectionType::Simple,
            Pick::Word => SelectionType::Semantic,
            Pick::Line => SelectionType::Lines,
        };
        let point = self.point(col, row);
        self.term.selection = Some(Selection::new(kind, point, side));
        self.generation += 1;
    }

    /// Moves the selection's moving end.
    pub fn extend(&mut self, col: u16, row: u16, side: Side) {
        let point = self.point(col, row);
        if let Some(selection) = self.term.selection.as_mut() {
            selection.update(point, side);
            self.generation += 1;
        }
    }

    pub fn clear_selection(&mut self) {
        if self.term.selection.take().is_some() {
            self.generation += 1;
        }
    }

    /// The selected text, if any is selected.
    pub fn selection_text(&self) -> Option<String> {
        self.term.selection_to_string().filter(|text| !text.is_empty())
    }

    pub fn has_selection(&self) -> bool {
        self.term.selection.as_ref().is_some_and(|selection| !selection.is_empty())
    }

    /// The OSC 8 link on the view's cell.
    pub fn link_at(&self, col: u16, row: u16) -> Option<String> {
        let point = self.point(col, row);
        if point.line.0 >= self.term.screen_lines() as i32 || point.line.0 < -(self.history() as i32) {
            return None;
        }
        self.term.grid()[point].hyperlink().map(|link| link.uri().to_owned())
    }

    /// The whole screen as text, one line per row, trailing spaces dropped (tests).
    pub fn screen_text(&self) -> String {
        let cols = self.term.columns();
        let mut lines = Vec::new();
        for row in 0..self.term.screen_lines() {
            let line = Line(row as i32 - self.display_offset() as i32);
            let text = self.term.bounds_to_string(Point::new(line, Column(0)), Point::new(line, Column(cols - 1)));
            lines.push(text.trim_end().to_owned());
        }
        lines.join("\n")
    }
}
