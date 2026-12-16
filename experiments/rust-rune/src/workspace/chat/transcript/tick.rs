//! The running turn's clocks: the indicator's elapsed time and the durations of live folds and running calls. They
//! change every second, so they paint through a `LiveText` in the box their last build gave them, and the view builds
//! again only when a label takes another shape (another digit, the first minute) and needs a new box. Tabular digits
//! keep a label of the same shape the same width (`tabular-nums`, as `ThinkingIndicator.tsx`). A name can't follow a
//! `LiveText`, so a button a clock sits in leaves the ticking time out of its name and is described by the clock
//! instead (`El::described_by`), which reads the painted text: a reader still hears the time, and nothing builds.
//!
//! The transcript is a region, reused whole while nothing it reads changes, so a clock keeps its `LiveText` across
//! builds and is built with the text it had when its label last changed shape: a reused transcript and one built
//! again then agree. Every clock reads one `Tracked` cell, touched when a label changes shape.

use std::cell::{Cell, RefCell};
use std::collections::HashMap;

use rune::{El, LiveText, TextStyle, Tracked, text};

use super::summary::format_step_duration;
use crate::data::Millis;
use crate::logic::marks::display_clock::format_elapsed;
use crate::theme::typography::UI_TABULAR;

/// What a clock counts from, and how it reads.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Clock {
    /// The run indicator's "3m 07s".
    Elapsed(Millis),
    /// A call's or a fold's "12.4s".
    Step(Millis),
}

impl Clock {
    pub fn label(self, now: Millis) -> String {
        match self {
            Clock::Elapsed(start) => format_elapsed((now - start) as f64),
            Clock::Step(start) => format_step_duration((now - start).max(0) as f64),
        }
    }
}

struct Entry {
    clock: Clock,
    live: LiveText,
    /// The text the element is built with: the label when it last changed shape.
    drawn: String,
    shape: String,
    /// The build of the transcript that last drew it.
    build: u64,
}

/// The clocks the open Chat's view drew, by element key.
#[derive(Default)]
pub struct Ticks {
    entries: RefCell<HashMap<String, Entry>>,
    build: Cell<u64>,
    shapes: Tracked<()>,
}

fn shape(label: &str) -> String {
    label.chars().map(|c| if c.is_ascii_digit() { '0' } else { c }).collect()
}

impl Ticks {
    /// Starts a build of the transcript: the clocks it doesn't draw again stop counting.
    pub fn begin(&self) {
        self.build.set(self.build.get() + 1);
    }

    /// The label of `clock` at `now`, keyed `key`, painted again by [`Ticks::advance`].
    pub fn text(&self, key: &str, clock: Clock, now: Millis, style: TextStyle) -> El {
        let () = *self.shapes;
        let label = clock.label(now);
        let mut entries = self.entries.borrow_mut();
        let entry = entries.entry(key.to_owned()).or_insert_with(|| Entry {
            clock,
            live: LiveText::new(label.as_str()),
            drawn: String::new(),
            shape: String::new(),
            build: 0,
        });
        let shaped = shape(&label);
        if entry.shape != shaped {
            entry.shape = shaped;
            entry.drawn.clone_from(&label);
        }
        entry.clock = clock;
        entry.build = self.build.get();
        entry.live.set(label.as_str());
        text(entry.drawn.clone()).key(key.to_owned()).font(style.features(UI_TABULAR)).live_text(&entry.live)
    }

    /// Paints every clock at `now`. True when the view has to build again: a label changed shape and needs a new box.
    pub fn advance(&self, now: Millis) -> bool {
        let build = self.build.get();
        let mut entries = self.entries.borrow_mut();
        entries.retain(|_, entry| entry.build == build);
        let mut rebuild = false;
        for entry in entries.values_mut() {
            let label = entry.clock.label(now);
            rebuild |= shape(&label) != entry.shape;
            entry.live.set(label);
        }
        if rebuild {
            Tracked::touch(&self.shapes);
        }
        rebuild
    }

    /// What the clock keyed `key` shows now.
    pub fn label(&self, key: &str) -> Option<String> {
        self.entries.borrow().get(key).map(|entry| entry.live.get().to_string())
    }

    pub fn is_empty(&self) -> bool {
        self.entries.borrow().is_empty()
    }

    pub fn clear(&self) {
        self.entries.borrow_mut().clear();
    }
}
