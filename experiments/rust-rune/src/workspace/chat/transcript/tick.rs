//! The running turn's clocks: the indicator's elapsed time and the durations of live folds and running calls. They
//! change every second, so they paint through a `LiveText` in the box their last build gave them, and the view builds
//! again only when a label takes another shape (another digit, the first minute) and needs a new box. Tabular digits
//! keep a label of the same shape the same width (`tabular-nums`, as `ThinkingIndicator.tsx`). A clock that is also
//! part of an accessible name (a fold header's, a call's) builds again each second it changes, as that name can't
//! follow a `LiveText`.

use std::cell::RefCell;
use std::collections::HashMap;

use rune::{El, LiveText, TextStyle, text};

use super::summary::{format_elapsed, format_step_duration};
use crate::data::Millis;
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
            Clock::Elapsed(start) => format_elapsed(now - start),
            Clock::Step(start) => format_step_duration((now - start).max(0) as f64),
        }
    }
}

struct Entry {
    clock: Clock,
    named: bool,
    live: LiveText,
    shape: String,
}

/// The clocks the open Chat's view drew, by element key.
#[derive(Default)]
pub struct Ticks {
    entries: RefCell<HashMap<String, Entry>>,
}

fn shape(label: &str) -> String {
    label.chars().map(|c| if c.is_ascii_digit() { '0' } else { c }).collect()
}

impl Ticks {
    /// The label of `clock` at `now`, keyed `key`, painted again by [`Ticks::advance`].
    pub fn text(&self, key: &str, clock: Clock, now: Millis, style: TextStyle) -> El {
        self.draw(key, clock, now, style, false)
    }

    /// [`Ticks::text`] for a clock its parent's accessible name also reads.
    pub fn named_text(&self, key: &str, clock: Clock, now: Millis, style: TextStyle) -> El {
        self.draw(key, clock, now, style, true)
    }

    fn draw(&self, key: &str, clock: Clock, now: Millis, style: TextStyle, named: bool) -> El {
        let label = clock.label(now);
        let mut entries = self.entries.borrow_mut();
        let entry = entries.entry(key.to_owned()).or_insert_with(|| Entry {
            clock,
            named,
            live: LiveText::new(label.as_str()),
            shape: String::new(),
        });
        entry.clock = clock;
        entry.named = named;
        entry.shape = shape(&label);
        entry.live.set(label.as_str());
        text(label).key(key.to_owned()).font(style.features(UI_TABULAR)).live_text(&entry.live)
    }

    /// Paints every clock at `now`. True when the view has to build again: a label changed shape and needs a new box,
    /// or a named one changed.
    pub fn advance(&self, now: Millis) -> bool {
        let mut rebuild = false;
        for entry in self.entries.borrow_mut().values_mut() {
            let label = entry.clock.label(now);
            rebuild |= shape(&label) != entry.shape;
            rebuild |= entry.live.set(label) && entry.named;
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
