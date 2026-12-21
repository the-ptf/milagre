//! One device on screen: the receiver page's session (`receiver` in `shared/simulator-receiver.mjs`). `start` opens a
//! viewer and pulls frames from the daemon's relay (images every 67 ms, H.264 as fast as it decodes), reads the
//! status every second (three with video), takes control once the display is ready, and sends touches, buttons,
//! keys and rotations through the input queue. A failure stops it, shows why and reconnects with backoff (1, 2, 4, 8,
//! 15 seconds, five times). Every answer carries the epoch it was asked in; a restart makes the old ones void.

use serde_json::{Value, json};

use super::calls::{SLOW_WAIT, WAIT};
use super::geometry::Capture;
use super::queue::{InputQueue, TOO_SLOW};
use super::types::{Connection, Device, Format, FrameRequest, Input, Opened, Orientation, Point, Status};
use super::typing::Typing;
use super::worker::{Done, Job, Screen, Worker};
use crate::app::State;
use crate::platform::video;

/// The connection the viewer's calls use; frames and input take their own, so a frame waiting on the relay never
/// holds back a touch.
pub const LANE: &str = "simulator";
pub const FRAMES: &str = "simulator-frames";
pub const INPUT: &str = "simulator-input";

/// How long, in seconds, the relay waits between pictures.
pub const FRAME_EVERY: f64 = 0.067;
pub const LOST: &str = "Simulator connection lost. Retry to reconnect.";
pub const NO_CONNECT: &str = "Video or input could not connect. Check that the simulator is running and retry.";
pub const NO_DISPLAY: &str = "The simulator did not finish changing its display. Retry to reconnect.";
pub const NO_RELAY: &str = "Update Milagre on this Mac to relay simulator video.";
pub const INVALID_FRAME: &str = "Invalid simulator frame.";
pub const BLOCKED_HINT: &str = "If touches don't respond, reset input.";
pub const RESET_WARNING: &str = "Resetting input restarts the simulator's home screen and closes its apps.";

/// The extras' Retry button: Reconnect while the stream runs, Retry after a failure.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Retry {
    Reconnect,
    Retry,
}

/// One device's session.
#[derive(Debug)]
pub struct Viewer {
    pub device: Device,
    pub computer: String,
    pub chat: String,
    /// Remote Chats ask for reduced frames (`simulatorQualityFor`).
    pub reduced: bool,
    pub screen: Screen,
    pub epoch: u64,
    pub id: Option<String>,
    pub status: Option<Status>,
    pub queue: Option<InputQueue>,
    queue_id: u64,
    queue_for: (String, u64),
    pub sequence: u64,
    pub reconnect_at: Option<f64>,
    pub reconnect_attempts: u32,
    pub relaying: bool,
    pub painted: Option<u64>,
    pub request: FrameRequest,
    formats: Vec<String>,
    after: u64,
    pub next_pull: Option<f64>,
    pulling: bool,
    /// H.264 arrived: the surface shows, not the picture.
    pub decoding: bool,
    pub video_broken: bool,
    pub heartbeat: Option<(f64, f64)>,
    polling: bool,
    pub deadline: Option<f64>,
    pub rotation_deadline: Option<f64>,
    pub rotating: Option<u64>,
    /// A Duo's hinge angle being dragged or sent, and whether it was sent: the slider shows it until the display settles.
    pub hinge_draft: Option<(f64, bool)>,
    pub frames: bool,
    pub active: bool,
    pub stopped: bool,
    pub claiming: bool,
    pub repairing: bool,
    pub confirm_repair: Option<f64>,
    last_capture: Option<Capture>,
    pub connection: Connection,
    pub failure: Option<String>,
    pub retry: Option<Retry>,
    pub extras: bool,
    tried_control: bool,
    worker: Option<Worker>,
    /// The one contact a mouse makes, while it presses the screen.
    pub touching: Option<Point>,
    pub typing: Typing,
}

impl Viewer {
    pub fn new(device: Device, computer: &str, chat: &str) -> Viewer {
        Viewer {
            device,
            computer: computer.to_owned(),
            chat: chat.to_owned(),
            reduced: computer != crate::data::LOCAL,
            screen: Screen::default(),
            epoch: 0,
            id: None,
            status: None,
            queue: None,
            queue_id: 0,
            queue_for: (String::new(), 0),
            sequence: 0,
            reconnect_at: None,
            reconnect_attempts: 0,
            relaying: false,
            painted: None,
            request: FrameRequest::default(),
            formats: Vec::new(),
            after: 0,
            next_pull: None,
            pulling: false,
            decoding: false,
            video_broken: false,
            heartbeat: None,
            polling: false,
            deadline: None,
            rotation_deadline: None,
            rotating: None,
            frames: false,
            active: false,
            stopped: true,
            claiming: false,
            repairing: false,
            confirm_repair: None,
            last_capture: None,
            connection: Connection::Connecting,
            failure: None,
            retry: None,
            extras: false,
            hinge_draft: None,
            tried_control: false,
            worker: None,
            touching: None,
            typing: Typing::default(),
        }
    }

    /// `displayReady`: frames are on screen for the status's display and the host is ready for input.
    pub fn display_ready(&self) -> bool {
        let Some(status) = &self.status else { return false };
        self.active && self.frames && status.ready && (!self.relaying || self.painted == Some(status.shown_generation()))
    }

    /// Ready, and not restarting input.
    pub fn ready(&self) -> bool {
        self.display_ready() && !self.repairing
    }

    /// Whether the host can send a still picture of the screen.
    pub fn offers_image(&self) -> bool {
        self.formats.iter().any(|format| format == "image")
    }

    /// Ready, with this viewer in control: what Home, Back, Rotate and touches need.
    pub fn controls(&self) -> bool {
        self.ready() && self.status.as_ref().is_some_and(|status| status.controlling)
    }

    /// What the stage lays out: the status's capture, the last one, or an iPhone's.
    pub fn capture(&self) -> Capture {
        self.status.as_ref().and_then(Capture::of).or(self.last_capture).unwrap_or(Capture::DEFAULT)
    }

    /// "Device Hub" or input-blocked hints from the host, shown under the extras.
    pub fn input_hint(&self) -> bool {
        self.controls() && self.status.as_ref().is_some_and(|status| status.device_hub_input_active || status.input_blocked)
    }

    /// The live status line (`#message`).
    pub fn message(&self) -> &str {
        if let Some(failure) = &self.failure
            && !self.active
        {
            return failure;
        }
        let Some(status) = self.status.as_ref().filter(|_| self.frames) else { return "Connecting video..." };
        if !status.ready {
            "Preparing simulator input..."
        } else if status.controlling {
            "You control this simulator"
        } else {
            "View only. Another viewer may control it."
        }
    }

    /// `render`'s connection state, and what a ready display settles.
    pub fn report(&mut self) {
        let ready = self.ready();
        self.connection = if !self.active {
            if self.connection == Connection::Error { Connection::Error } else { Connection::Paused }
        } else if !ready {
            let shown = self.status.as_ref().map(Status::shown_generation);
            if self.rotating.is_some() || (self.frames && self.relaying && self.painted != shown) {
                Connection::Rotating
            } else {
                Connection::Connecting
            }
        } else if self.status.as_ref().is_some_and(|status| status.controlling) {
            Connection::Live
        } else {
            Connection::ViewOnly
        };
        if !self.controls() && self.confirm_repair.is_some() {
            self.confirm_repair = None;
        }
        if self.typing.open && super::typing::status(self).is_some_and(|status| !status.keyboard) {
            self.typing.open = false;
            self.typing.note.clear();
        }
        if ready {
            self.retry = Some(Retry::Reconnect);
            self.reconnect_attempts = 0;
            self.deadline = None;
        }
    }

    fn clear_input(&mut self) {
        if let Some(queue) = &mut self.queue {
            queue.dispose();
        }
        self.queue = None;
        self.touching = None;
    }

    /// Ends the session; the viewer id the host should close, if it had one.
    fn stop(&mut self) -> Option<String> {
        self.epoch += 1;
        self.active = false;
        self.stopped = true;
        self.frames = false;
        self.painted = None;
        self.clear_input();
        self.heartbeat = None;
        self.next_pull = None;
        self.pulling = false;
        self.polling = false;
        self.worker = None;
        self.decoding = false;
        self.reconnect_at = None;
        self.deadline = None;
        self.rotation_deadline = None;
        self.rotating = None;
        self.hinge_draft = None;
        self.status = None;
        self.typing.held.clear();
        self.id.take()
    }
}

fn now(s: &State) -> f64 {
    s.simulator.clock
}

/// The open viewer, while it still runs in `epoch`.
pub fn current(s: &mut State, epoch: u64) -> Option<&mut Viewer> {
    s.simulator.viewer.as_mut().filter(|v| v.epoch == epoch)
}

fn close(s: &mut State, computer: &str, viewer: String) {
    s.simulator_call(LANE, computer, "simulator:close", json!([{ "viewerId": viewer }]), WAIT, |_, _| false);
}

/// Ends the open viewer's session without reporting it (`stop(false)`).
fn stop(s: &mut State) {
    let Some(v) = s.simulator.viewer.as_mut() else { return };
    let computer = v.computer.clone();
    if let Some(old) = v.stop() {
        close(s, &computer, old);
    }
}

/// Closes the open viewer for good: the panel closed, the device changed or the Chat did.
pub fn dispose(s: &mut State) {
    stop(s);
    s.simulator.viewer = None;
}

/// `start`: a fresh session for the open viewer's device.
pub fn start(s: &mut State) {
    stop(s);
    let deadline = now(s) + 45.0;
    let Some(v) = s.simulator.viewer.as_mut() else { return };
    v.stopped = false;
    v.active = true;
    v.claiming = false;
    v.tried_control = false;
    v.sequence = 0;
    v.retry = None;
    v.failure = None;
    v.deadline = Some(deadline);
    v.report();
    let (epoch, computer) = (v.epoch, v.computer.clone());
    let args = json!([{ "deviceId": v.device.id, "chatId": v.chat }]);
    s.simulator_call(LANE, &computer, "simulator:open", args, SLOW_WAIT, move |s, answer| opened(s, epoch, answer));
}

fn opened(s: &mut State, epoch: u64, answer: anyhow::Result<Value>) -> bool {
    let live = s.simulator.viewer.as_ref().is_some_and(|v| v.epoch == epoch && !v.stopped);
    let value = match answer {
        Ok(value) => value,
        Err(error) => {
            if live {
                fail(s, &error.to_string());
            }
            return live;
        }
    };
    let Some(opened) = Opened::parse(&value) else {
        if live {
            fail(s, LOST);
        }
        return live;
    };
    let source = s.source.clone();
    let Some(v) = current(s, epoch).filter(|_| live) else {
        let computer = s.simulator.viewer.as_ref().map(|v| v.computer.clone()).unwrap_or_default();
        close(s, &computer, opened.viewer);
        return false;
    };
    if let Some(device) = opened.device {
        v.device = device;
    }
    v.id = Some(opened.viewer);
    v.relaying = opened.relays;
    if !v.relaying {
        fail(s, NO_RELAY);
        return true;
    }
    v.request = FrameRequest::choose(&opened.formats, v.reduced, !v.video_broken);
    v.formats = opened.formats;
    v.after = 0;
    let period = if v.request.format == Some(Format::Video) { 3.0 } else { 1.0 };
    v.worker = Some(Worker::new(v.screen.clone(), &source));
    v.report();
    let at = now(s);
    if let Some(v) = current(s, epoch) {
        v.heartbeat = Some((at + period, period));
    }
    pull(s);
    poll_status(s);
    true
}

/// Asks the relay for the next frame.
pub fn pull(s: &mut State) {
    let Some(v) = s.simulator.viewer.as_mut() else { return };
    let Some(id) = v.id.clone().filter(|_| v.active && !v.repairing && !v.pulling) else { return };
    v.pulling = true;
    v.next_pull = None;
    let (epoch, computer, args) = (v.epoch, v.computer.clone(), v.request.args(&id, v.after));
    s.simulator_call(FRAMES, &computer, "simulator:frame", args, WAIT, move |s, answer| frame_landed(s, epoch, answer));
}

fn next_pull(s: &mut State, epoch: u64) {
    let at = now(s);
    if let Some(v) = current(s, epoch) {
        v.next_pull = Some(at + if v.decoding { 0.0 } else { FRAME_EVERY });
    }
}

const SAFE_INTEGER: u64 = (1 << 53) - 1;

fn frame_landed(s: &mut State, epoch: u64, answer: anyhow::Result<Value>) -> bool {
    let Some(v) = current(s, epoch) else { return false };
    v.pulling = false;
    if v.repairing {
        return false;
    }
    let frame = match answer {
        Err(error) => return frame_failed(s, epoch, &error.to_string()),
        Ok(Value::Null) => {
            next_pull(s, epoch);
            return false;
        }
        Ok(frame) => frame,
    };
    let mime = frame.get("mimeType").and_then(Value::as_str).unwrap_or_default();
    let video = mime == "video/avcc";
    let sequence = frame.get("sequence").and_then(Value::as_u64).filter(|n| *n <= SAFE_INTEGER && *n > v.after);
    let Some(sequence) = sequence.filter(|_| video || mime == "image/jpeg" || mime == "image/png") else {
        return frame_failed(s, epoch, INVALID_FRAME);
    };
    let Some(data) = frame.get("data").and_then(Value::as_str) else {
        return frame_failed(s, epoch, if video { video::INVALID } else { super::worker::INVALID_IMAGE });
    };
    if video {
        v.decoding = true;
    }
    let job = Job { epoch, sequence, video, data: data.to_owned(), status: frame.get("status").cloned().unwrap_or(Value::Null) };
    match v.worker.as_mut().and_then(|worker| worker.decode(job)) {
        Some(done) => decoded(s, done),
        None => false,
    }
}

/// H.264 that fails before its first picture falls back to pictures when the host offers them (`videoFallback`).
fn fall_back(s: &mut State, epoch: u64) -> bool {
    let Some(v) = current(s, epoch) else { return false };
    if v.request.format != Some(Format::Video) || v.frames || !v.formats.iter().any(|format| format == "image") {
        return false;
    }
    v.video_broken = true;
    start(s);
    true
}

fn frame_failed(s: &mut State, epoch: u64, message: &str) -> bool {
    if current(s, epoch).is_none_or(|v| v.repairing) {
        return false;
    }
    if !fall_back(s, epoch) {
        fail(s, message);
    }
    true
}

/// A frame the worker finished: on screen, or why not.
pub fn decoded(s: &mut State, done: Done) -> bool {
    let Some(v) = current(s, done.epoch) else { return false };
    if v.repairing {
        return false;
    }
    let painted = match done.outcome {
        Ok(painted) => painted,
        Err(message) => return frame_failed(s, done.epoch, &message),
    };
    let generation = Status::parse(&done.status).map(|status| status.shown_generation());
    let mut changed = false;
    if painted && (!v.frames || v.painted != generation) {
        v.frames = true;
        v.painted = generation;
        changed = true;
    }
    v.after = done.sequence;
    changed |= adopt(s, done.epoch, &done.status);
    next_pull(s, done.epoch);
    if let Some(v) = current(s, done.epoch) {
        v.report();
    }
    changed
}

/// Reports from the decode thread.
pub fn finished(s: &mut State) -> bool {
    let done = s.simulator.viewer.as_ref().and_then(|v| v.worker.as_ref()).map(Worker::finished).unwrap_or_default();
    done.into_iter().fold(false, |changed, done| decoded(s, done) | changed)
}

/// `adopt`: takes a status and claims control the first time the host is ready.
fn adopt(s: &mut State, epoch: u64, value: &Value) -> bool {
    let Some(status) = Status::parse(value) else { return false };
    let mut changed = accept_status(s, epoch, status.clone());
    if let Some(v) = current(s, epoch)
        && status.ready
        && !v.tried_control
    {
        v.tried_control = true;
        claim(s, false);
        changed = true;
    }
    changed
}

/// `acceptStatus`: a newer or equal generation replaces the status; a rotation waits for the next one.
pub fn accept_status(s: &mut State, epoch: u64, mut value: Status) -> bool {
    let Some(v) = current(s, epoch) else { return false };
    if v.status.as_ref().is_some_and(|status| status.generation > value.generation) {
        return false;
    }
    if let Some(rotating) = v.rotating {
        if value.generation == rotating || !value.ready {
            value.ready = false;
        } else {
            v.rotating = None;
            v.rotation_deadline = None;
        }
    }
    if v.status.as_ref().is_some_and(|status| status.generation != value.generation || status.controlling != value.controlling) {
        v.clear_input();
    }
    let changed = v.status.as_ref() != Some(&value);
    if value.width > 0.0 && value.height > 0.0 {
        v.last_capture = Capture::of(&value);
    }
    if value.controlling && v.queue.is_none() {
        v.queue_id += 1;
        v.queue = Some(InputQueue::default());
        v.queue_for = (v.id.clone().unwrap_or_default(), value.generation);
    }
    let held = format!("{}:{}", value.generation, value.controlling);
    if v.typing.lease != held {
        v.typing.held.clear();
        v.typing.lease = held;
    }
    v.status = Some(value);
    let before = v.connection;
    v.report();
    changed || before != v.connection
}

/// The heartbeat's status read (`poll`).
pub fn poll_status(s: &mut State) {
    let Some(v) = s.simulator.viewer.as_mut() else { return };
    let Some(id) = v.id.clone().filter(|_| !v.polling && v.active && !v.repairing) else { return };
    v.polling = true;
    let (epoch, computer) = (v.epoch, v.computer.clone());
    s.simulator_call(LANE, &computer, "simulator:status", json!([{ "viewerId": id }]), WAIT, move |s, answer| {
        let Some(v) = current(s, epoch) else { return false };
        v.polling = false;
        if v.repairing {
            return false;
        }
        match answer {
            Ok(value) => adopt(s, epoch, &value),
            Err(error) => {
                fail(s, &error.to_string());
                true
            }
        }
    });
}

/// `claim`: asks to control the device; `take_over` takes it from another viewer.
pub fn claim(s: &mut State, take_over: bool) {
    let Some(v) = s.simulator.viewer.as_mut() else { return };
    let Some(id) = v.id.clone() else { return };
    v.claiming = true;
    let (epoch, computer) = (v.epoch, v.computer.clone());
    let args = json!([{ "viewerId": id, "takeOver": take_over }]);
    s.simulator_call(LANE, &computer, "simulator:control", args, WAIT, move |s, answer| {
        if current(s, epoch).is_none_or(|v| !v.active) {
            return false;
        }
        match answer.map(|value| Status::parse(&value)) {
            Ok(Some(status)) => {
                accept_status(s, epoch, status);
            }
            Ok(None) => fail(s, LOST),
            Err(error) => fail(s, &error.to_string()),
        }
        if let Some(v) = current(s, epoch) {
            v.claiming = false;
            v.report();
        }
        true
    });
}

/// `fail`: stops, shows why, opens the extras with Retry, and reconnects with backoff.
pub fn fail(s: &mut State, message: &str) {
    stop(s);
    let at = now(s);
    let Some(v) = s.simulator.viewer.as_mut() else { return };
    v.connection = Connection::Error;
    v.failure = Some(if message.is_empty() { LOST.to_owned() } else { message.to_owned() });
    v.retry = Some(Retry::Retry);
    v.extras = false;
    if v.reconnect_attempts < 5 {
        let delay = (2f64.powi(v.reconnect_attempts as i32)).min(15.0);
        v.reconnect_attempts += 1;
        v.reconnect_at = Some(at + delay);
    }
}

/// Reconnect: the pill over a failed screen, or the extras' button.
pub fn retry(s: &mut State) {
    if let Some(v) = s.simulator.viewer.as_mut() {
        v.extras = false;
        v.reconnect_attempts = 0;
    }
    start(s);
}

/// Queues `event`; a backlog past the limit ends the session.
pub fn push(s: &mut State, event: Input) {
    let Some(v) = s.simulator.viewer.as_mut() else { return };
    let Some(queue) = v.queue.as_mut() else { return };
    if queue.push(event).is_err() {
        fail(s, TOO_SLOW);
        return;
    }
    drain(s);
}

fn drain(s: &mut State) {
    let Some(v) = s.simulator.viewer.as_mut() else { return };
    let Some(event) = v.queue.as_mut().and_then(InputQueue::take) else { return };
    v.sequence += 1;
    let (epoch, queue, computer) = (v.epoch, v.queue_id, v.computer.clone());
    let (viewer, generation) = v.queue_for.clone();
    let args = json!([{ "viewerId": viewer, "sequence": v.sequence, "generation": generation, "event": event.to_json() }]);
    let wait = if event.slow() { SLOW_WAIT } else { WAIT };
    s.simulator_call(INPUT, &computer, "simulator:input", args, wait, move |s, answer| {
        let Some(v) = current(s, epoch) else { return false };
        let mine = v.queue_id == queue && v.queue.as_ref().is_some_and(|queue| !queue.disposed());
        match answer {
            Err(error) => {
                if mine {
                    fail(s, &error.to_string());
                }
                mine
            }
            Ok(result) if result.get("accepted").and_then(Value::as_bool) != Some(true) => {
                v.clear_input();
                let Some(id) = v.id.clone() else { return true };
                let computer = v.computer.clone();
                s.simulator_call(LANE, &computer, "simulator:status", json!([{ "viewerId": id }]), WAIT, move |s, answer| match answer {
                    Ok(value) => Status::parse(&value).is_some_and(|status| accept_status(s, epoch, status)),
                    Err(error) => {
                        if current(s, epoch).is_some() {
                            fail(s, &error.to_string());
                        }
                        true
                    }
                });
                true
            }
            Ok(_) => {
                if mine {
                    if let Some(queue) = v.queue.as_mut() {
                        queue.sent();
                    }
                    drain(s);
                }
                false
            }
        }
    });
}

/// `changeGeometry`: a rotation, pose or hinge change. Touches wait for the display's next generation.
pub fn change_geometry(s: &mut State, event: Input) -> bool {
    let at = now(s);
    let Some(v) = s.simulator.viewer.as_mut() else { return false };
    if v.queue.is_none() || v.touching.is_some() || !v.controls() {
        return false;
    }
    let Some(generation) = v.status.as_ref().map(|status| status.generation) else { return false };
    v.rotating = Some(generation);
    v.rotation_deadline = Some(at + if matches!(event, Input::Rotate(_)) { 8.0 } else { 30.0 });
    let epoch = v.epoch;
    push(s, event);
    if let Some(v) = current(s, epoch) {
        if let Some(status) = v.status.as_mut() {
            status.ready = false;
        }
        v.report();
    }
    true
}

/// Rotate: portrait and landscape left in turn; iPhones don't turn upside down.
pub fn rotate(s: &mut State) {
    let Some(orientation) = s.simulator.viewer.as_ref().and_then(|v| v.status.as_ref()).map(|status| status.orientation) else {
        return;
    };
    let next = if orientation.landscape() { Orientation::Portrait } else { Orientation::LandscapeLeft };
    change_geometry(s, Input::Rotate(next));
}

/// Reset input: the first press warns for six seconds, the second restarts the simulator's input.
pub fn repair(s: &mut State) {
    let at = now(s);
    let Some(v) = s.simulator.viewer.as_mut() else { return };
    let Some(id) = v.id.clone().filter(|_| !v.repairing && v.controls()) else { return };
    if v.confirm_repair.is_none() {
        v.confirm_repair = Some(at + 6.0);
        return;
    }
    v.repairing = true;
    v.confirm_repair = None;
    v.heartbeat = None;
    v.next_pull = None;
    v.clear_input();
    v.report();
    let (epoch, computer) = (v.epoch, v.computer.clone());
    s.simulator_call(LANE, &computer, "simulator:repair", json!([{ "viewerId": id }]), SLOW_WAIT, move |s, answer| {
        let live = current(s, epoch).is_some();
        match answer {
            Ok(_) if live => start(s),
            Err(error) if live => fail(s, &error.to_string()),
            _ => {}
        }
        if let Some(v) = s.simulator.viewer.as_mut() {
            v.repairing = false;
            v.confirm_repair = None;
            v.report();
        }
        true
    });
}

/// The rail's More: shows or hides the extras.
pub fn toggle_extras(s: &mut State) {
    if let Some(v) = s.simulator.viewer.as_mut() {
        v.extras = !v.extras;
    }
}

/// What comes due on the viewer's clock: reconnects, deadlines, the repair warning, frames and the heartbeat.
pub fn tick(s: &mut State, clock: f64, tx: &mut rune::Tx) -> bool {
    let Some(v) = s.simulator.viewer.as_mut() else { return false };
    let due = |at: Option<f64>| at.is_some_and(|at| at <= clock);
    if due(v.reconnect_at) {
        v.reconnect_at = None;
        start(s);
        return true;
    }
    if due(v.deadline) {
        fail(s, NO_CONNECT);
        return true;
    }
    if due(v.rotation_deadline) {
        fail(s, NO_DISPLAY);
        return true;
    }
    let mut changed = false;
    if v.hinge_draft.is_some_and(|(_, sent)| sent) && v.rotating.is_none() {
        v.hinge_draft = None;
        changed = true;
    }
    if due(v.confirm_repair) {
        v.confirm_repair = None;
        changed = true;
    }
    if v.typing.toast.as_ref().is_some_and(|(_, until)| *until <= clock) {
        v.typing.toast = None;
        changed = true;
    }
    let heartbeat = v.heartbeat.filter(|(at, _)| *at <= clock);
    if let Some((at, period)) = heartbeat {
        v.heartbeat = Some((at.max(clock - period) + period, period));
    }
    if due(v.next_pull) {
        pull(s);
    }
    if heartbeat.is_some() {
        poll_status(s);
    }
    if let Some(v) = s.simulator.viewer.as_ref() {
        let times = [v.reconnect_at, v.deadline, v.rotation_deadline, v.confirm_repair, v.next_pull, v.heartbeat.map(|(at, _)| at)];
        for at in times.into_iter().flatten().chain(v.typing.toast.as_ref().map(|(_, until)| *until)) {
            tx.wake_at(at);
        }
    }
    changed
}

/// A Duo's pose button.
pub fn pose(s: &mut State, pose: &str) {
    let supported = s.simulator.viewer.as_ref().and_then(|v| v.status.as_ref()).is_some_and(|status| status.supports_hinge);
    if supported
        && change_geometry(s, Input::Pose(pose.to_owned()))
        && let Some(v) = s.simulator.viewer.as_mut()
    {
        v.hinge_draft = None;
    }
}

/// The hinge slider: `held` while the handle is dragged, then the angle goes to the device when it moved by a degree.
pub fn hinge(s: &mut State, angle: f64, held: bool) {
    let Some(v) = s.simulator.viewer.as_mut() else { return };
    let current = v.status.as_ref().and_then(|status| status.hinge_angle);
    if held {
        v.hinge_draft = Some((angle, false));
        return;
    }
    let supported = v.status.as_ref().is_some_and(|status| status.supports_hinge);
    let moved = current.is_none_or(|current| (current - angle).abs() >= 1.0);
    let sent = supported && moved && (0.0..=180.0).contains(&angle) && change_geometry(s, Input::Hinge(angle));
    if let Some(v) = s.simulator.viewer.as_mut() {
        v.hinge_draft = sent.then_some((angle, true));
    }
}
