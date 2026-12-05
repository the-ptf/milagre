//! Hover handlers that build the view again only when what they keep changes: the pointer crossing from one row to
//! the next leaves one and enters the other, and only one of the two moves the hover.

use rune::Tx;

/// Sets `slot` to `value`, building nothing when it already held it.
pub fn set<T: PartialEq>(slot: &mut T, value: T, tx: &mut Tx) {
    if *slot == value {
        tx.live_only();
    } else {
        *slot = value;
    }
}

/// `slot` names `id` while the pointer is over it and clears as it leaves, unless another took it first.
pub fn track<T: PartialEq + Clone>(slot: &mut Option<T>, id: &T, on: bool, tx: &mut Tx) {
    if on {
        set(slot, Some(id.clone()), tx);
    } else if slot.as_ref() == Some(id) {
        *slot = None;
    } else {
        tx.live_only();
    }
}
