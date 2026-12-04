//! Chromium's work inside Rune's run loop, and the application protocol Chromium expects of `NSApp`.
//!
//! Rune owns the main run loop, so Chromium runs with an external message pump: whenever it asks for work
//! ([`schedule`], from any thread) a block on the main dispatch queue runs `cef_do_message_loop_work`, and while it is
//! up a pass runs at least every 33 ms, as cefclient's external pump does. Only the newest request counts.
//!
//! Chromium checks that `NSApp` conforms to `CefAppProtocol` and asks it whether an event is being sent; winit's
//! `NSApplication` doesn't, so [`adopt_app`] adds the protocol, its two methods and a `sendEvent:` that sets the flag
//! around winit's own.

use std::cell::Cell;
use std::ffi::{CStr, c_void};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

use objc2::runtime::{AnyClass, AnyObject, AnyProtocol, Bool, Imp, Sel};
use objc2::{msg_send, sel};

/// The longest Chromium waits between passes while it runs.
const MAX_DELAY_MS: i64 = 1000 / 30;

static GENERATION: AtomicU64 = AtomicU64::new(0);
static RUNNING: AtomicBool = AtomicBool::new(false);

thread_local! {
    static WORKING: Cell<bool> = const { Cell::new(false) };
    static SENDING: Cell<bool> = const { Cell::new(false) };
    static SEND_EVENT: Cell<Option<SendEvent>> = const { Cell::new(None) };
}

#[repr(C)]
struct Queue {
    _private: [u8; 0],
}

#[link(name = "System", kind = "dylib")]
unsafe extern "C" {
    static _dispatch_main_q: Queue;
    fn dispatch_time(when: u64, delta: i64) -> u64;
    fn dispatch_after_f(when: u64, queue: *const Queue, context: *mut c_void, work: extern "C" fn(*mut c_void));
}

/// Starts the pump, once Chromium is initialized.
pub fn start() {
    RUNNING.store(true, Ordering::SeqCst);
    schedule(0);
}

/// Stops it, before Chromium shuts down.
pub fn stop() {
    RUNNING.store(false, Ordering::SeqCst);
}

/// Runs a pass after `delay_ms`, replacing any pass already asked for.
pub fn schedule(delay_ms: i64) {
    let generation = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    let delay = delay_ms.clamp(0, MAX_DELAY_MS) * 1_000_000;
    // SAFETY: the main queue lives for the process; `fire` takes the generation as an integer, not a pointer.
    unsafe { dispatch_after_f(dispatch_time(0, delay), &raw const _dispatch_main_q, generation as usize as *mut c_void, fire) };
}

extern "C" fn fire(context: *mut c_void) {
    let generation = context as usize as u64;
    if generation != GENERATION.load(Ordering::SeqCst) || !RUNNING.load(Ordering::SeqCst) {
        return;
    }
    if WORKING.get() {
        return schedule(MAX_DELAY_MS);
    }
    WORKING.set(true);
    cef::do_message_loop_work();
    WORKING.set(false);
    if generation == GENERATION.load(Ordering::SeqCst) {
        schedule(MAX_DELAY_MS);
    }
}

/// One pass now, on the main thread (closing pages before shutdown).
pub fn work() {
    if !WORKING.get() {
        WORKING.set(true);
        cef::do_message_loop_work();
        WORKING.set(false);
    }
}

type SendEvent = extern "C" fn(&AnyObject, Sel, &AnyObject);

extern "C" fn is_handling_send_event(_app: &AnyObject, _sel: Sel) -> Bool {
    Bool::new(SENDING.get())
}

extern "C" fn set_handling_send_event(_app: &AnyObject, _sel: Sel, handling: Bool) {
    SENDING.set(handling.as_bool());
}

extern "C" fn send_event(app: &AnyObject, sel: Sel, event: &AnyObject) {
    let before = SENDING.replace(true);
    if let Some(original) = SEND_EVENT.get() {
        original(app, sel, event);
    }
    SENDING.set(before);
}

fn protocol(name: &CStr) -> Option<&'static AnyProtocol> {
    if let Some(found) = AnyProtocol::get(name) {
        return Some(found);
    }
    // SAFETY: a new, empty protocol registered once under a name nothing else registered.
    unsafe {
        let made = objc2::ffi::objc_allocateProtocol(name.as_ptr());
        if made.is_null() {
            return None;
        }
        objc2::ffi::objc_registerProtocol(made);
    }
    AnyProtocol::get(name)
}

/// Makes `NSApp` the application Chromium expects. Main thread, after Rune made the app, before Chromium starts.
pub fn adopt_app() {
    // SAFETY: plain Objective-C runtime calls on the main thread: the shared application exists once Rune's loop runs,
    // the added methods have the selectors' signatures, and `sendEvent:` keeps calling the implementation it replaced.
    unsafe {
        let Some(nsapp) = AnyClass::get(c"NSApplication") else { return };
        let app: *mut AnyObject = msg_send![nsapp, sharedApplication];
        let Some(app) = app.as_ref() else { return };
        let class = app.class() as *const AnyClass as *mut AnyClass;
        let responds: bool = msg_send![app, respondsToSelector: sel!(isHandlingSendEvent)];
        if responds {
            return;
        }
        let getter: Imp = std::mem::transmute::<extern "C" fn(&AnyObject, Sel) -> Bool, Imp>(is_handling_send_event);
        let setter: Imp = std::mem::transmute::<extern "C" fn(&AnyObject, Sel, Bool), Imp>(set_handling_send_event);
        objc2::ffi::class_addMethod(class.cast(), sel!(isHandlingSendEvent), getter, c"B@:".as_ptr());
        objc2::ffi::class_addMethod(class.cast(), sel!(setHandlingSendEvent:), setter, c"v@:B".as_ptr());
        for name in [c"CrAppProtocol", c"CrAppControlProtocol", c"CefAppProtocol"] {
            if let Some(protocol) = protocol(name) {
                objc2::ffi::class_addProtocol(class.cast(), (protocol as *const AnyProtocol).cast());
            }
        }
        if let Some(method) = (*class).instance_method(sel!(sendEvent:)) {
            let wrapper = std::mem::transmute::<SendEvent, Imp>(send_event);
            let original = method.set_implementation(wrapper);
            SEND_EVENT.set(Some(std::mem::transmute::<Imp, SendEvent>(original)));
        }
    }
}
