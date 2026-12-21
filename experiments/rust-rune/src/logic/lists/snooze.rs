//! After `packages/shared/src/snooze.mjs`: which Chats are set aside, the Subchats that sleep with a snoozed Chat, and
//! the wake labels of the Snoozed list.

use std::cmp::Ordering;
use std::collections::HashSet;

const MINUTE: i64 = 60 * 1000;

/// `isSnoozed`: asleep until a later time, and neither Done nor archived.
pub fn is_snoozed(snoozed_until: Option<i64>, done: bool, archived: bool, now: i64) -> bool {
    snoozed_until.is_some_and(|until| until != 0 && until > now) && !done && !archived
}

/// `asleepAbove`: the Chats above `key` that are set aside, nearest first. A loop in a broken chain stops where it
/// repeats.
pub fn asleep_above<K: Clone + Eq + std::hash::Hash>(key: &K, parent_of: impl Fn(&K) -> Option<K>, asleep: impl Fn(&K) -> bool) -> Vec<K> {
    let mut found = Vec::new();
    let mut seen: HashSet<K> = HashSet::from([key.clone()]);
    let mut at = parent_of(key);
    while let Some(current) = at {
        if !seen.insert(current.clone()) {
            break;
        }
        if asleep(&current) {
            found.push(current.clone());
        }
        at = parent_of(&current);
    }
    found
}

/// `withoutSleepingFamilies`: `rows` without the Subchats whose parent, or a Chat further up, is set aside.
pub fn without_sleeping_families<T: Clone>(
    rows: &[T],
    key_of: impl Fn(&T) -> String,
    parent_of: impl Fn(&T) -> Option<String>,
    asleep: impl Fn(&T) -> bool,
) -> Vec<T> {
    if !rows.iter().any(&asleep) {
        return rows.to_vec();
    }
    let by_key: std::collections::HashMap<String, &T> = rows.iter().map(|row| (key_of(row), row)).collect();
    let parent_at = |at: &String| by_key.get(at).and_then(|row| parent_of(row));
    let asleep_at = |at: &String| by_key.get(at).is_some_and(|row| asleep(row));
    rows.iter().filter(|row| asleep_above(&key_of(row), parent_at, asleep_at).is_empty()).cloned().collect()
}

/// `snoozeWakeLabel`: rounded to the nearest minute, `45m`, `3h`, `2d`.
pub fn wake_label(until: i64, now: i64) -> String {
    let minutes = (((until - now) as f64) / MINUTE as f64).round().max(1.0) as i64;
    if minutes < 60 {
        return format!("{minutes}m");
    }
    let hours = (minutes as f64 / 60.0).round() as i64;
    if hours < 24 { format!("{hours}h") } else { format!("{}d", (hours as f64 / 24.0).round() as i64) }
}

/// `bySnoozedUntil`: the one waking soonest first.
pub fn by_snoozed_until(a: Option<i64>, b: Option<i64>) -> Ordering {
    a.unwrap_or(0).cmp(&b.unwrap_or(0))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_chat_is_snoozed_until_it_wakes_unless_it_is_done_or_archived() {
        assert!(is_snoozed(Some(200), false, false, 100));
        assert!(!is_snoozed(Some(100), false, false, 100));
        assert!(!is_snoozed(None, false, false, 100));
        assert!(!is_snoozed(Some(200), true, false, 100));
        assert!(!is_snoozed(Some(200), false, true, 100));
    }

    #[test]
    fn subchats_sleep_with_a_snoozed_parent_or_a_chat_further_up() {
        let rows = [("a", None, true), ("b", Some("a"), false), ("c", Some("b"), false), ("d", None, false)];
        let kept = without_sleeping_families(&rows, |r| r.0.to_owned(), |r| r.1.map(str::to_owned), |r| r.2);
        assert_eq!(kept.iter().map(|r| r.0).collect::<Vec<_>>(), ["a", "d"]);
        let awake = [("a", None, false), ("b", Some("a"), false)];
        assert_eq!(without_sleeping_families(&awake, |r| r.0.to_owned(), |r| r.1.map(str::to_owned), |r| r.2).len(), 2);
    }

    #[test]
    fn a_loop_in_a_broken_chain_stops_where_it_repeats() {
        let parent = |k: &&str| match *k {
            "a" => Some("b"),
            "b" => Some("a"),
            _ => None,
        };
        assert_eq!(asleep_above(&"a", parent, |_| true), ["b"]);
    }

    #[test]
    fn wake_labels_round_to_the_nearest_unit() {
        let now = 0;
        assert_eq!(wake_label(30_000, now), "1m");
        assert_eq!(wake_label(45 * MINUTE, now), "45m");
        assert_eq!(wake_label(95 * MINUTE, now), "2h");
        assert_eq!(wake_label(26 * 60 * MINUTE, now), "1d");
        assert_eq!(wake_label(60 * 60 * MINUTE, now), "3d");
    }

    #[test]
    fn the_typescript_source_keeps_these_rules() {
        let Some(source) = crate::logic::copy::source::shared("snooze.mjs") else { return };
        assert!(source.contains("session.snoozed_until > now && !session.done_at && !session.archived"));
        assert!(source.contains("if (hours < 24) return `${hours}h`;"));
        assert!(source.contains("Math.round(hours / 24)}d"));
    }
}
