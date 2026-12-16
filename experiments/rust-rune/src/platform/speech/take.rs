//! A take's recording, off the UI thread: what main's renderer does with `getUserMedia`, `createStreamingDictation`
//! and `dictation.transcribe`. The microphone's audio goes to 16 kHz, through [`Stream`]'s phrases, to the speech
//! host; the window drains [`TakeEvent`]s when woken.
//!
//! [`Microphone`] is the real one; [`Scripted`] plays a fixed take for the fixture, the snapshots and the tests.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use super::SpeechHost;
use crate::logic::dictation::stream::{Resampler, Stream, level_db};
use crate::logic::dictation::{Error, ErrorKind, meter_level};
use crate::platform::audio::{self, Permission};

/// What a take is told: the model, the language Whisper listens for and its prompt.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct TakeOptions {
    pub model: String,
    pub language: String,
    pub prompt: String,
}

/// What a take reports, in order.
#[derive(Clone, Debug, PartialEq)]
pub enum TakeEvent {
    /// The microphone is open and the model loaded.
    Recording,
    /// The input's level, 0..1.
    Level(f64),
    /// The words so far, of which `settled` bytes can no longer change.
    Partial {
        text: String,
        settled: usize,
    },
    /// After Stop: the take's words.
    Done(String),
    Failed(Error),
}

/// Starts takes.
pub trait Recorder: Send + Sync {
    fn start(&self, options: TakeOptions) -> Box<dyn Take>;
}

/// A take being recorded.
pub trait Take {
    /// The events since the last call.
    fn events(&mut self) -> Vec<TakeEvent>;
    /// Stops listening; what was heard is recognized, then [`TakeEvent::Done`] comes.
    fn stop(&mut self);
    /// Drops the take: nothing more comes.
    fn cancel(&mut self);
    /// The prompt the next phrases are recognized with, once the Project's names arrive.
    fn set_prompt(&mut self, prompt: String);
}

/// The microphone and the speech host.
pub struct Microphone {
    pub host: Arc<SpeechHost>,
}

struct Running {
    events: Receiver<TakeEvent>,
    stop: Arc<AtomicBool>,
    cancel: Arc<AtomicBool>,
    prompt: Arc<Mutex<String>>,
}

impl Take for Running {
    fn events(&mut self) -> Vec<TakeEvent> {
        self.events.try_iter().collect()
    }

    fn stop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }

    fn cancel(&mut self) {
        self.cancel.store(true, Ordering::Relaxed);
    }

    fn set_prompt(&mut self, prompt: String) {
        *self.prompt.lock().unwrap_or_else(|poison| poison.into_inner()) = prompt;
    }
}

impl Recorder for Microphone {
    fn start(&self, options: TakeOptions) -> Box<dyn Take> {
        let (sender, events) = channel();
        let stop = Arc::new(AtomicBool::new(false));
        let cancel = Arc::new(AtomicBool::new(false));
        let prompt = Arc::new(Mutex::new(options.prompt.clone()));
        let take =
            Recording { host: self.host.clone(), options, prompt: prompt.clone(), sender, stop: stop.clone(), cancel: cancel.clone() };
        std::thread::Builder::new().name("dictation-take".into()).spawn(move || take.run()).expect("take thread");
        Box::new(Running { events, stop, cancel, prompt })
    }
}

struct Recording {
    host: Arc<SpeechHost>,
    options: TakeOptions,
    prompt: Arc<Mutex<String>>,
    sender: Sender<TakeEvent>,
    stop: Arc<AtomicBool>,
    cancel: Arc<AtomicBool>,
}

const LEVEL_EVERY: Duration = Duration::from_millis(50);
const PERMISSION_EVERY: Duration = Duration::from_millis(500);

impl Recording {
    fn send(&self, event: TakeEvent) {
        if !self.cancel.load(Ordering::Relaxed) && self.sender.send(event).is_ok() {
            super::wake_window();
        }
    }

    fn fail(&self, error: Error) {
        self.send(TakeEvent::Failed(error));
    }

    fn run(self) {
        if audio::permission() == Permission::Denied {
            return self.fail(Error::of(ErrorKind::Permission));
        }
        if let Err(message) = self.host.prepare(&self.options.model) {
            return self.fail(Error::failed(&message));
        }
        let (sink, chunks) = channel();
        let mut input = match audio::open(sink) {
            Ok(input) => Some(input),
            Err(message) => return self.fail(Error::failed(&message)),
        };
        self.send(TakeEvent::Recording);
        let mut stream = Stream::new();
        let mut resampler = Resampler::default();
        let (mut levelled, mut checked) = (Instant::now(), Instant::now());
        loop {
            if self.cancel.load(Ordering::Relaxed) {
                return;
            }
            if self.stop.load(Ordering::Relaxed) && !stream.stopped() {
                input = None;
                stream.stop();
            }
            if input.is_some() {
                match chunks.recv_timeout(Duration::from_millis(40)) {
                    Ok(chunk) => {
                        let mut pcm = resampler.push(&chunk.data, chunk.rate, chunk.channels);
                        for more in chunks.try_iter() {
                            pcm.extend(resampler.push(&more.data, more.rate, more.channels));
                        }
                        stream.append(&pcm);
                        if levelled.elapsed() >= LEVEL_EVERY && !pcm.is_empty() {
                            levelled = Instant::now();
                            self.send(TakeEvent::Level(meter_level(Some(level_db(&pcm[pcm.len().saturating_sub(1600)..])))));
                        }
                    }
                    Err(RecvTimeoutError::Timeout) => {}
                    Err(RecvTimeoutError::Disconnected) => return self.fail(Error::failed("The microphone stopped.")),
                }
                if checked.elapsed() >= PERMISSION_EVERY {
                    checked = Instant::now();
                    if audio::permission() == Permission::Denied {
                        return self.fail(Error::of(ErrorKind::Permission));
                    }
                }
            }
            while let Some(job) = stream.next_job() {
                if self.cancel.load(Ordering::Relaxed) {
                    return;
                }
                let prompt = self.prompt.lock().unwrap_or_else(|poison| poison.into_inner()).clone();
                match self.host.transcribe(&self.options.model, &job.pcm, &self.options.language, &prompt) {
                    Ok(text) if stream.complete(&job, &text) => {
                        self.send(TakeEvent::Partial { text: stream.transcript(), settled: stream.settled() });
                    }
                    Ok(_) => {}
                    Err(message) => return self.fail(Error::failed(&message)),
                }
            }
            if stream.finished() {
                return self.send(TakeEvent::Done(stream.transcript()));
            }
        }
    }
}

/// A take that plays fixed events: the opening ones at once, the rest after Stop.
#[derive(Clone, Debug, Default)]
pub struct Scripted {
    pub opening: Vec<TakeEvent>,
    pub after_stop: Vec<TakeEvent>,
    /// The options each take started with.
    pub started: Arc<Mutex<Vec<TakeOptions>>>,
    /// Every prompt a take was given after it started.
    pub prompts: Arc<Mutex<Vec<String>>>,
}

impl Scripted {
    /// The fixture's take: a phrase heard while recording and its words after Stop.
    pub fn fixture() -> Scripted {
        let text = "Fix the dictation ring in the composer";
        Scripted {
            opening: vec![TakeEvent::Recording, TakeEvent::Level(0.4), TakeEvent::Partial { text: "Fix the dictation".into(), settled: 0 }],
            after_stop: vec![TakeEvent::Done(text.into())],
            ..Scripted::default()
        }
    }
}

struct Played {
    prompts: Arc<Mutex<Vec<String>>>,
    waiting: VecDeque<TakeEvent>,
    after_stop: Vec<TakeEvent>,
    stopped: bool,
    cancelled: bool,
}

impl Take for Played {
    fn events(&mut self) -> Vec<TakeEvent> {
        if self.cancelled {
            return Vec::new();
        }
        self.waiting.drain(..).collect()
    }

    fn stop(&mut self) {
        if !self.stopped {
            self.stopped = true;
            self.waiting.extend(std::mem::take(&mut self.after_stop));
        }
    }

    fn cancel(&mut self) {
        self.cancelled = true;
    }

    fn set_prompt(&mut self, prompt: String) {
        self.prompts.lock().unwrap_or_else(|poison| poison.into_inner()).push(prompt);
    }
}

impl Recorder for Scripted {
    fn start(&self, options: TakeOptions) -> Box<dyn Take> {
        self.started.lock().unwrap_or_else(|poison| poison.into_inner()).push(options);
        Box::new(Played {
            prompts: self.prompts.clone(),
            waiting: self.opening.clone().into(),
            after_stop: self.after_stop.clone(),
            stopped: false,
            cancelled: false,
        })
    }
}
