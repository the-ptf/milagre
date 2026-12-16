//! The AppKit side of a page: its browser's view placed in the window's content view, in window points from the top
//! left as Rune lays it out.

use std::ffi::c_void;

use objc2::encode::{Encode, Encoding};
use objc2::msg_send;
use objc2::runtime::{AnyClass, AnyObject, Bool};
use rune::raw_window_handle::RawWindowHandle;

#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct Frame {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

// SAFETY: `Frame` has `CGRect`'s layout: two `CGFloat` pairs.
unsafe impl Encode for Frame {
    const ENCODING: Encoding = Encoding::Struct(
        "CGRect",
        &[
            Encoding::Struct("CGPoint", &[Encoding::Double, Encoding::Double]),
            Encoding::Struct("CGSize", &[Encoding::Double, Encoding::Double]),
        ],
    );
}

fn object<'a>(view: *mut c_void) -> Option<&'a AnyObject> {
    // SAFETY: AppKit view pointers from Rune's window handle and Chromium's browser host, alive on the main thread.
    unsafe { view.cast::<AnyObject>().as_ref() }
}

/// The window's content view, the pages' parent.
pub fn content_view() -> Option<*mut c_void> {
    let mut found = None;
    crate::platform::window::with(|window| {
        found = window
            .with_raw_handle(|handle| match handle.as_raw() {
                RawWindowHandle::AppKit(appkit) => Some(appkit.ns_view.as_ptr()),
                _ => None,
            })
            .ok()
            .flatten();
    });
    found
}

/// The parent's height in points, which a top-left rect needs in an unflipped view.
pub fn height(parent: *mut c_void) -> f64 {
    let Some(parent) = object(parent) else { return 0.0 };
    // SAFETY: `bounds` is a read-only NSView property, read on the main thread.
    let bounds: Frame = unsafe { msg_send![parent, bounds] };
    bounds.height
}

/// Puts `view` at `[x, y, w, h]` from the parent's top left.
pub fn set_frame(view: *mut c_void, parent: *mut c_void, [x, y, w, h]: [f32; 4]) {
    let (Some(view), Some(parent_view)) = (object(view), object(parent)) else { return };
    // SAFETY: NSView geometry on the main thread.
    unsafe {
        let flipped: Bool = msg_send![parent_view, isFlipped];
        let (w, h) = (f64::from(w.max(1.0)), f64::from(h.max(1.0)));
        let top = f64::from(y);
        let y = if flipped.as_bool() { top } else { height(parent) - top - h };
        let frame = Frame { x: f64::from(x), y, width: w, height: h };
        let _: () = msg_send![view, setFrame: frame];
    }
}

pub fn set_hidden(view: *mut c_void, hidden: bool) {
    let Some(view) = object(view) else { return };
    // SAFETY: an NSView setter on the main thread.
    unsafe {
        let _: () = msg_send![view, setHidden: Bool::new(hidden)];
    }
}

/// Gives the keyboard back to `parent` (Rune's view) when the window's first responder sits in `view`: a hidden or
/// closing page must not keep Escape, ⌘K and the other app keys from reaching Rune.
pub fn reclaim_focus(view: *mut c_void, parent: *mut c_void) {
    let (Some(view), Some(parent)) = (object(view), object(parent)) else { return };
    let Some(ns_view) = AnyClass::get(c"NSView") else { return };
    // SAFETY: NSWindow and NSView queries and `makeFirstResponder:` on the main thread; the responder is only asked
    // `isDescendantOf:` once it is known to be a view.
    unsafe {
        let window: *mut AnyObject = msg_send![view, window];
        let Some(window) = window.as_ref() else { return };
        let responder: *mut AnyObject = msg_send![window, firstResponder];
        let Some(responder) = responder.as_ref() else { return };
        let is_view: Bool = msg_send![responder, isKindOfClass: ns_view];
        if !is_view.as_bool() {
            return;
        }
        let inside: Bool = msg_send![responder, isDescendantOf: view];
        if inside.as_bool() {
            let _: Bool = msg_send![window, makeFirstResponder: parent];
        }
    }
}

/// Rounds the page's bottom corners to sit inside its card, as main's `clip-path: inset(… round 0 0 r r)`.
pub fn round_bottom(view: *mut c_void, radius: f32) {
    let Some(view) = object(view) else { return };
    // SAFETY: plain NSView and CALayer setters on the main thread; the layer exists once `wantsLayer` is set.
    unsafe {
        let _: () = msg_send![view, setWantsLayer: Bool::YES];
        let layer: *mut AnyObject = msg_send![view, layer];
        if let Some(layer) = layer.as_ref() {
            let _: () = msg_send![layer, setCornerRadius: f64::from(radius)];
            let _: () = msg_send![layer, setMaskedCorners: 3usize];
            let _: () = msg_send![layer, setMasksToBounds: Bool::new(radius > 0.0)];
        }
    }
}

/// Takes a closed page's view out of the window, which lets Chromium destroy it.
pub fn remove(view: *mut c_void) {
    let Some(view) = object(view) else { return };
    // SAFETY: an NSView method on the main thread; the superview releases the view.
    unsafe {
        let _: () = msg_send![view, removeFromSuperview];
    }
}
