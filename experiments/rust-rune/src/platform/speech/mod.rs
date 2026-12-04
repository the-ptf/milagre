//! What `electron/dictation.cjs` does in main's main process: the speech models on this computer (their download
//! states, downloads with progress, cancelling and deleting them) and the recognizer that turns a phrase of 16 kHz
//! audio into words, loaded once, used by one take at a time and released after three idle minutes.
//!
//! The models live where main keeps them, `<userData>/dictation` ([`catalog::models_dir`]), so a model downloaded
//! there is used as is. Whisper runs through whisper.cpp ([`engine`], the `whisper` feature); Parakeet's files
//! download, but this build has no engine for them yet.
//!
//! The window reaches it as main's renderer does, through the `app:dictation-*` methods ([`SpeechHost::call`]); a
//! take's recorder calls [`SpeechHost::transcribe`] directly.

pub mod catalog;
pub mod download;
#[cfg(all(feature = "whisper", target_os = "macos"))]
mod engine;
pub mod take;
#[cfg(test)]
mod tests;

use std::collections::HashMap;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::task::{Context, Poll, Waker};
use std::time::{Duration, Instant};

use anyhow::anyhow;
use serde_json::{Value, json};

use crate::data::DataFuture;
use crate::logic::dictation::text::silent_pcm;
use catalog::{Engine, Model};
use download::Fetch;

/// `IDLE_RELEASE_MS`.
pub const IDLE_RELEASE: Duration = Duration::from_secs(3 * 60);
const PROGRESS_EVERY: Duration = Duration::from_millis(100);
const NO_PARAKEET: &str = "This build can't run Parakeet yet. Pick a Whisper model in Settings › Voice.";

/// One model's state on this computer (`DictationModelState`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ModelState {
    pub id: String,
    pub ready: bool,
    pub size: u64,
    pub received: Option<u64>,
}

/// A loaded model that turns 16 kHz mono audio into words.
pub trait Recognizer: Send {
    fn transcribe(&mut self, pcm: &[i16], language: &str, prompt: &str) -> Result<String, String>;
}

/// Loads a model's recognizer from the models folder.
pub type Opener = dyn Fn(&Path, &Model) -> Result<Box<dyn Recognizer>, String> + Send + Sync;

/// A value another thread hands over once, waited on as a future or by blocking.
pub struct Answer<T> {
    slot: Arc<(Mutex<Slot<T>>, Condvar)>,
}

struct Slot<T> {
    value: Option<Result<T, String>>,
    waker: Option<Waker>,
}

/// The sending side of an [`Answer`].
pub struct Reply<T> {
    slot: Arc<(Mutex<Slot<T>>, Condvar)>,
}

/// A new answer and the reply that fills it.
pub fn answer<T>() -> (Reply<T>, Answer<T>) {
    let slot = Arc::new((Mutex::new(Slot { value: None, waker: None }), Condvar::new()));
    (Reply { slot: slot.clone() }, Answer { slot })
}

impl<T> Answer<T> {
    /// An answer already filled.
    pub fn now(value: Result<T, String>) -> Answer<T> {
        let (reply, answer) = answer();
        reply.send(value);
        answer
    }

    /// Blocks until the value comes.
    pub fn wait(self) -> Result<T, String> {
        let (lock, ready) = &*self.slot;
        let mut slot = lock.lock().unwrap_or_else(|poison| poison.into_inner());
        loop {
            if let Some(value) = slot.value.take() {
                return value;
            }
            slot = ready.wait(slot).unwrap_or_else(|poison| poison.into_inner());
        }
    }
}

impl<T> Future for Answer<T> {
    type Output = Result<T, String>;

    fn poll(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output> {
        let mut slot = self.slot.0.lock().unwrap_or_else(|poison| poison.into_inner());
        match slot.value.take() {
            Some(value) => Poll::Ready(value),
            None => {
                slot.waker = Some(cx.waker().clone());
                Poll::Pending
            }
        }
    }
}

impl<T> Reply<T> {
    pub fn send(self, value: Result<T, String>) {
        let (lock, ready) = &*self.slot;
        let waker = {
            let mut slot = lock.lock().unwrap_or_else(|poison| poison.into_inner());
            slot.value = Some(value);
            slot.waker.take()
        };
        ready.notify_all();
        if let Some(waker) = waker {
            waker.wake();
        }
    }
}

struct Running {
    received: Arc<AtomicU64>,
    cancel: Arc<AtomicBool>,
    waiters: Vec<Reply<()>>,
}

struct Loaded {
    id: String,
    recognizer: Box<dyn Recognizer>,
    used: Instant,
}

/// This computer's speech models and recognizer.
pub struct SpeechHost {
    dir: PathBuf,
    models: Vec<Model>,
    fetch: Arc<dyn Fetch>,
    open: Box<Opener>,
    downloads: Mutex<HashMap<String, Running>>,
    loaded: Mutex<Option<Loaded>>,
    generation: AtomicU64,
    wake: Mutex<Option<Arc<dyn Fn() + Send + Sync>>>,
    reported: Mutex<Option<Instant>>,
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poison| poison.into_inner())
}

impl SpeechHost {
    pub fn new(dir: PathBuf, models: Vec<Model>, fetch: Arc<dyn Fetch>, open: Box<Opener>) -> Arc<SpeechHost> {
        Arc::new(SpeechHost {
            dir,
            models,
            fetch,
            open,
            downloads: Mutex::default(),
            loaded: Mutex::default(),
            generation: AtomicU64::new(0),
            wake: Mutex::default(),
            reported: Mutex::default(),
        })
    }

    /// The models folder.
    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// Wakes the window through `wake` whenever a model's state changes.
    pub fn set_wake(&self, wake: Arc<dyn Fn() + Send + Sync>) {
        *lock(&self.wake) = Some(wake);
    }

    /// Goes up by one on every change of a model's state.
    pub fn generation(&self) -> u64 {
        self.generation.load(Ordering::Acquire)
    }

    fn announce(&self) {
        self.generation.fetch_add(1, Ordering::AcqRel);
        let wake = lock(&self.wake).clone();
        if let Some(wake) = wake {
            wake();
        }
    }

    fn progress(&self) {
        let now = Instant::now();
        let mut reported = lock(&self.reported);
        if reported.is_some_and(|at| now.duration_since(at) < PROGRESS_EVERY) {
            return;
        }
        *reported = Some(now);
        drop(reported);
        self.announce();
    }

    fn model(&self, id: &str) -> Result<&Model, String> {
        self.models.iter().find(|model| model.id == id).ok_or_else(|| format!("There is no speech model named {id}."))
    }

    /// `status`: every model's state.
    pub fn status(&self) -> Vec<ModelState> {
        let downloads = lock(&self.downloads);
        self.models
            .iter()
            .map(|model| ModelState {
                id: model.id.clone(),
                ready: catalog::ready(&self.dir, model),
                size: model.size(),
                received: downloads.get(&model.id).map(|running| running.received.load(Ordering::Relaxed)),
            })
            .collect()
    }

    /// `download`: answers once model `id` is downloaded, at once when it already is. A second call while it
    /// downloads waits on the same download.
    pub fn download(self: &Arc<Self>, id: &str) -> Answer<()> {
        let model = match self.model(id) {
            Ok(model) => model.clone(),
            Err(message) => return Answer::now(Err(message)),
        };
        let (reply, answer) = answer();
        let mut downloads = lock(&self.downloads);
        if let Some(running) = downloads.get_mut(&model.id) {
            running.waiters.push(reply);
            return answer;
        }
        if catalog::ready(&self.dir, &model) {
            reply.send(Ok(()));
            return answer;
        }
        let received = Arc::new(AtomicU64::new(0));
        let cancel = Arc::new(AtomicBool::new(false));
        downloads.insert(model.id.clone(), Running { received: received.clone(), cancel: cancel.clone(), waiters: vec![reply] });
        drop(downloads);
        self.announce();
        let host = self.clone();
        std::thread::Builder::new()
            .name("speech-download".into())
            .spawn(move || {
                let result = download::run(&host.dir, &model, host.fetch.as_ref(), &received, &cancel, &|| host.progress());
                let waiters = lock(&host.downloads).remove(&model.id).map(|running| running.waiters).unwrap_or_default();
                host.announce();
                for waiter in waiters {
                    waiter.send(result.clone());
                }
            })
            .expect("download thread");
        answer
    }

    /// `cancel`: stops model `id`'s download, if it is downloading.
    pub fn cancel(&self, id: &str) {
        if let Some(running) = lock(&self.downloads).get(id) {
            running.cancel.store(true, Ordering::Relaxed);
        }
    }

    /// `remove`: stops its download, unloads it and deletes its files.
    pub fn remove(self: &Arc<Self>, id: &str) -> Result<(), String> {
        let model = self.model(id)?.clone();
        let stopping = lock(&self.downloads).get_mut(&model.id).map(|running| {
            running.cancel.store(true, Ordering::Relaxed);
            let (reply, answer) = answer();
            running.waiters.push(reply);
            answer
        });
        if let Some(stopping) = stopping {
            drop(stopping.wait());
        }
        let mut loaded = lock(&self.loaded);
        if loaded.as_ref().is_some_and(|loaded| loaded.id == model.id) {
            *loaded = None;
        }
        for file in &model.files {
            drop(std::fs::remove_file(self.dir.join(&file.file)));
        }
        drop(loaded);
        self.announce();
        Ok(())
    }

    fn warm<'a>(self: &Arc<Self>, loaded: &'a mut Option<Loaded>, id: &str) -> Result<&'a mut Loaded, String> {
        let model = self.model(id)?.clone();
        self.download(&model.id).wait()?;
        if loaded.as_ref().is_some_and(|loaded| loaded.id != model.id) {
            *loaded = None;
        }
        if loaded.is_none() {
            if model.engine == Engine::Parakeet {
                return Err(NO_PARAKEET.into());
            }
            let recognizer = (self.open)(&self.dir, &model)?;
            *loaded = Some(Loaded { id: model.id.clone(), recognizer, used: Instant::now() });
        }
        let current = loaded.as_mut().expect("loaded");
        current.used = Instant::now();
        Ok(current)
    }

    /// `prepare`: downloads model `id` if it must and loads it, so the first phrase doesn't wait for it.
    pub fn prepare(self: &Arc<Self>, id: &str) -> Result<(), String> {
        let mut loaded = lock(&self.loaded);
        self.warm(&mut loaded, id).map(drop)
    }

    /// `transcribe`: the words in `pcm` (16 kHz mono), nothing for under a tenth of a second or silence.
    pub fn transcribe(self: &Arc<Self>, id: &str, pcm: &[i16], language: &str, prompt: &str) -> Result<String, String> {
        if pcm.len() * 2 < 3200 || silent_pcm(pcm) {
            return Ok(String::new());
        }
        let mut loaded = lock(&self.loaded);
        let current = self.warm(&mut loaded, id)?;
        let text = current.recognizer.transcribe(pcm, language, prompt);
        current.used = Instant::now();
        text
    }

    /// Unloads the recognizer when it went unused for [`IDLE_RELEASE`] by `now`.
    pub fn release_idle(&self, now: Instant) {
        let Ok(mut loaded) = self.loaded.try_lock() else { return };
        if loaded.as_ref().is_some_and(|loaded| now.duration_since(loaded.used) >= IDLE_RELEASE) {
            *loaded = None;
        }
    }

    /// Whether a recognizer is loaded.
    pub fn loaded(&self) -> Option<String> {
        self.loaded.try_lock().ok().and_then(|loaded| loaded.as_ref().map(|loaded| loaded.id.clone()))
    }

    /// Answers one of main's `app:dictation-*` methods: `status`, `download`, `cancel`, `remove` and `prepare`.
    pub fn call(self: &Arc<Self>, method: &str, args: &Value) -> DataFuture<Value> {
        let id = args.get(0).and_then(Value::as_str).unwrap_or_else(|| self.models.first().map_or("", |model| model.id.as_str()));
        let id = id.to_string();
        match method.strip_prefix("app:dictation-").unwrap_or(method) {
            "status" => {
                let states: Vec<Value> = self
                    .status()
                    .into_iter()
                    .map(|state| json!({ "id": state.id, "ready": state.ready, "size": state.size, "received": state.received }))
                    .collect();
                Box::pin(std::future::ready(Ok(Value::Array(states))))
            }
            "download" => {
                let answer = self.download(&id);
                Box::pin(async move { answer.await.map(|()| Value::Null).map_err(|message| anyhow!(message)) })
            }
            "cancel" => {
                self.cancel(&id);
                Box::pin(std::future::ready(Ok(Value::Null)))
            }
            "remove" | "prepare" => {
                let (reply, answer) = answer();
                let host = self.clone();
                let remove = method.ends_with("remove");
                std::thread::spawn(move || reply.send(if remove { host.remove(&id) } else { host.prepare(&id) }));
                Box::pin(async move { answer.await.map(|()| Value::Null).map_err(|message| anyhow!(message)) })
            }
            other => Box::pin(std::future::ready(Err(anyhow!("No dictation method is called {other}.")))),
        }
    }
}

fn open_model(dir: &Path, model: &Model) -> Result<Box<dyn Recognizer>, String> {
    #[cfg(all(feature = "whisper", target_os = "macos"))]
    return engine::open(dir, model);
    #[cfg(not(all(feature = "whisper", target_os = "macos")))]
    {
        let _ = (dir, model);
        Err("This build has no speech engine.".into())
    }
}

static WAKE: OnceLock<Arc<dyn Fn() + Send + Sync>> = OnceLock::new();

/// How the window's speech host wakes the window; set once at launch.
pub fn install_wake(wake: Arc<dyn Fn() + Send + Sync>) {
    let _ = WAKE.set(wake);
}

/// Wakes the window, when one is open.
pub fn wake_window() {
    if let Some(wake) = WAKE.get() {
        wake();
    }
}

/// The window's speech host: main's models folder for the daemon this window reads, the network, whisper.cpp.
pub fn host() -> &'static Arc<SpeechHost> {
    static HOST: OnceLock<Arc<SpeechHost>> = OnceLock::new();
    HOST.get_or_init(|| {
        let profile = std::env::var_os("MILAGRE_RUNE_PROFILE").filter(|profile| !profile.is_empty()).map(PathBuf::from);
        let dir = catalog::models_dir(profile.as_deref()).unwrap_or_else(|| std::env::temp_dir().join("milagre-dictation"));
        let host = SpeechHost::new(dir, catalog::desktop(), Arc::new(download::Http), Box::new(open_model));
        if let Some(wake) = WAKE.get() {
            host.set_wake(wake.clone());
        }
        let idle = Arc::downgrade(&host);
        std::thread::Builder::new()
            .name("speech-idle".into())
            .spawn(move || {
                while let Some(host) = idle.upgrade() {
                    host.release_idle(Instant::now());
                    drop(host);
                    std::thread::sleep(Duration::from_secs(30));
                }
            })
            .expect("idle thread");
        host
    })
}
