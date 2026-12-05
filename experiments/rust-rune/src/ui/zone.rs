//! Zones: parts of the window (the sidebar card, the transcript) built again only when something they read changes,
//! so a keystroke in the composer leaves the sidebar as it was and a new sidebar row leaves the transcript.
//!
//! A zone is a [`rune::region_with`]: it notes every [`rune::Tracked`] field of [`State`](crate::app::State) it reads
//! and is reused whole until one of them is written. What it reads that isn't tracked (the window's size, the look)
//! goes in its inputs. Its id is its root element's key, which the region keys its subtree by.
//!
//! Debug builds build a reused zone again and compare. Tests fail on any difference, so a zone that reads state it
//! doesn't track fails the test that changes that state.

use std::cell::RefCell;
use std::collections::HashMap;
use std::hash::Hash;

use rune::El;

use crate::ui::overlay::Layer;

#[cfg(test)]
thread_local! {
    static BUILDS: std::cell::RefCell<std::collections::HashMap<&'static str, usize>> = Default::default();
}

/// The subtree `build` returns, keyed `id`, reused while nothing it reads and none of `inputs` change.
#[cfg_attr(debug_assertions, track_caller)]
pub fn zone(id: &'static str, inputs: impl Hash, build: impl FnOnce() -> El) -> El {
    let el = rune::region_with(id, inputs, || {
        #[cfg(test)]
        if rune::tracked::is_recording() {
            BUILDS.with_borrow_mut(|builds| *builds.entry(id).or_default() += 1);
        }
        build()
    });
    #[cfg(test)]
    {
        let warnings = rune::memo::region_warnings();
        assert!(warnings.is_empty(), "{}", warnings.join("\n"));
    }
    el
}

/// What each zone that draws over the window put in the frame's overlay layer when it last built, by id.
#[derive(Default)]
pub struct Overlays(RefCell<HashMap<&'static str, Layer>>);

/// [`zone`] for a subtree that also puts menus, pickers or hover cards in `layer`: a reused zone puts there again what
/// its last build did, so it stays a zone while they show.
#[cfg_attr(debug_assertions, track_caller)]
pub fn zone_over(id: &'static str, inputs: impl Hash, overlays: &Overlays, layer: &mut Layer, build: impl FnOnce(&mut Layer) -> El) -> El {
    let mut built = None;
    let el = zone(id, inputs, || {
        let mut over = Layer::new();
        let el = build(&mut over);
        built = Some(over);
        el
    });
    let mut kept = overlays.0.borrow_mut();
    match built {
        Some(over) => {
            layer.extend(over.iter().cloned());
            kept.insert(id, over);
        }
        None => layer.extend(kept.get(id).into_iter().flatten().cloned()),
    }
    el
}

/// How many times the zone `id` was built on this thread, not counting debug builds' checks of a reused one.
#[cfg(test)]
pub fn builds(id: &str) -> usize {
    BUILDS.with_borrow(|builds| builds.get(id).copied().unwrap_or(0))
}
