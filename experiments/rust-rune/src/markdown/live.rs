//! What a streaming reply shows and when: `useThrottledValue(text, STREAM_RENDER_MS)` in `Markdown.tsx` (the text
//! the view draws moves at most every 50 ms) and `CodeBlock`'s `STREAM_SETTLE_MS` (code is highlighted as it stood
//! at the last 120 ms pause, the lines after it plain). Time comes from the caller's clock, so tests step it.

/// `STREAM_RENDER_MS`.
pub const STREAM_RENDER: f64 = 0.050;
/// `STREAM_SETTLE_MS`.
pub const STREAM_SETTLE: f64 = 0.120;

/// The reply being written: transcript item `item`, the text drawn (`shown`) and the text highlighted (`settled`).
#[derive(Clone, Debug, PartialEq)]
pub struct Live {
    pub item: usize,
    pub shown: String,
    pub settled: String,
    shown_at: f64,
    changed_at: f64,
}

impl Live {
    /// A reply first seen at `now`: drawn and highlighted as it is, as `useState(value)` starts.
    pub fn new(item: usize, text: &str, now: f64) -> Live {
        Live { item, shown: text.to_string(), settled: text.to_string(), shown_at: now, changed_at: now }
    }

    /// A reply caught mid-stream for a snapshot: `shown` drawn, `settled` highlighted, and no clock to move either.
    pub fn frozen(item: usize, shown: &str, settled: &str) -> Live {
        Live { item, shown: shown.to_string(), settled: settled.to_string(), shown_at: f64::INFINITY, changed_at: f64::INFINITY }
    }

    /// When [`Self::step`] next changes what is drawn for `text`: it does at any `now` from then on. `None`: nothing is
    /// waiting.
    pub fn due(&self, text: &str) -> Option<f64> {
        let shown = (text != self.shown).then_some(self.shown_at + STREAM_RENDER);
        let settled = (self.settled != self.shown).then_some(self.changed_at + STREAM_SETTLE);
        let due = match (shown, settled) {
            (Some(shown), Some(settled)) => Some(shown.min(settled)),
            (shown, settled) => shown.or(settled),
        };
        due.filter(|due| due.is_finite())
    }

    /// Moves to `text` as of `now`. Returns whether what is drawn changed, and when to look again (`None`: nothing
    /// is waiting).
    pub fn step(&mut self, text: &str, now: f64) -> (bool, Option<f64>) {
        let mut changed = false;
        let mut due: Option<f64> = None;
        if text != self.shown {
            let at = self.shown_at + STREAM_RENDER;
            if now >= at {
                self.shown = text.to_string();
                self.shown_at = now;
                self.changed_at = now;
                changed = true;
            } else {
                due = Some(at);
            }
        }
        if self.settled != self.shown {
            let at = self.changed_at + STREAM_SETTLE;
            if now >= at {
                self.settled = self.shown.clone();
                changed = true;
            } else {
                due = Some(due.map_or(at, |due| due.min(at)));
            }
        }
        (changed, due.filter(|due| due.is_finite()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_text_moves_at_most_every_fifty_milliseconds() {
        let mut live = Live::new(3, "a", 0.0);
        assert_eq!(live.step("ab", 0.01), (false, Some(STREAM_RENDER)));
        assert_eq!(live.shown, "a", "too soon after the last change");
        assert!(live.step("abc", 0.05).0);
        assert_eq!(live.shown, "abc", "the latest text, not the one that was waiting");
        assert_eq!(live.step("abcd", 0.07), (false, Some(0.1)));
        assert!(live.step("abcd", 0.1).0);
        assert_eq!(live.shown, "abcd");
    }

    #[test]
    fn code_settles_after_a_hundred_and_twenty_milliseconds_without_a_change() {
        let mut live = Live::new(0, "```ts\nlet a", 0.0);
        live.step("```ts\nlet a = 1;\nlet b", 0.06);
        assert_eq!(live.settled, "```ts\nlet a", "highlighting waits for a pause");
        assert_eq!(live.step("```ts\nlet a = 1;\nlet b", 0.1), (false, Some(0.06 + STREAM_SETTLE)));
        live.step("```ts\nlet a = 1;\nlet b", 0.2);
        assert_eq!(live.settled, "```ts\nlet a = 1;\nlet b");
        assert_eq!(live.step("```ts\nlet a = 1;\nlet b", 0.3), (false, None), "nothing left to wait for");
    }

    #[test]
    fn a_frozen_reply_never_moves() {
        let mut live = Live::frozen(1, "shown", "set");
        assert_eq!(live.step("shown", 10.0), (false, None));
        assert_eq!(live.settled, "set");
    }
}
