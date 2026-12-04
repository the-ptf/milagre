//! The speech host against a fake network and a fake recognizer, in a temporary models folder.

use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};

use sha2::{Digest, Sha256};

use super::catalog::{self, Engine, Model, ModelFile};
use super::download::{Fetch, FetchError};
use super::{ModelState, Recognizer, SpeechHost};
use crate::platform::tests::TempDir;

const BODY: &[u8] = b"a speech model's bytes, in three chunks of nine";

fn sha(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|byte| format!("{byte:02x}")).collect()
}

fn model(id: &str, files: &[(&str, &[u8])]) -> Model {
    Model {
        id: id.into(),
        engine: Engine::Whisper,
        english: false,
        files: files
            .iter()
            .map(|(name, body)| ModelFile {
                file: (*name).into(),
                size: body.len() as u64,
                sha256: sha(body),
                url: format!("https://models/{name}"),
            })
            .collect(),
    }
}

/// Serves `bodies` by URL in nine-byte chunks; with a gate, each chunk after the first waits for a go.
#[derive(Default)]
struct FakeFetch {
    bodies: Vec<(String, Vec<u8>)>,
    status: Option<u16>,
    calls: AtomicUsize,
    gate: Option<Mutex<Receiver<()>>>,
}

impl Fetch for FakeFetch {
    fn get(&self, url: &str, sink: &mut dyn FnMut(&[u8]) -> bool) -> Result<(), FetchError> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        if let Some(status) = self.status {
            return Err(FetchError::Status(status));
        }
        let body = self.bodies.iter().find(|(name, _)| url.ends_with(name.as_str())).map(|(_, body)| body.clone()).unwrap_or_default();
        for (index, chunk) in body.chunks(9).enumerate() {
            if index > 0
                && let Some(gate) = &self.gate
            {
                let _ = gate.lock().expect("gate").recv();
            }
            if !sink(chunk) {
                return Ok(());
            }
        }
        Ok(())
    }
}

fn serving(files: &[(&str, &[u8])]) -> FakeFetch {
    FakeFetch { bodies: files.iter().map(|(name, body)| ((*name).to_string(), body.to_vec())).collect(), ..FakeFetch::default() }
}

fn gated(files: &[(&str, &[u8])]) -> (FakeFetch, Sender<()>) {
    let (go, gate) = channel();
    (FakeFetch { gate: Some(Mutex::new(gate)), ..serving(files) }, go)
}

struct Echo;

impl Recognizer for Echo {
    fn transcribe(&mut self, pcm: &[i16], language: &str, prompt: &str) -> Result<String, String> {
        Ok(format!("{} samples in {language}{}", pcm.len(), if prompt.is_empty() { String::new() } else { format!(" after {prompt}") }))
    }
}

fn speech(dir: &Path, models: Vec<Model>, fetch: FakeFetch) -> (Arc<SpeechHost>, Arc<AtomicUsize>, Arc<FakeFetch>) {
    let loads = Arc::new(AtomicUsize::new(0));
    let opened = loads.clone();
    let fetch = Arc::new(fetch);
    let host = SpeechHost::new(
        dir.to_path_buf(),
        models,
        fetch.clone(),
        Box::new(move |_, _| {
            opened.fetch_add(1, Ordering::SeqCst);
            Ok(Box::new(Echo) as Box<dyn Recognizer>)
        }),
    );
    (host, loads, fetch)
}

struct Unpark(std::thread::Thread);

impl std::task::Wake for Unpark {
    fn wake(self: Arc<Self>) {
        self.0.unpark();
    }
}

fn block_on<T>(mut future: crate::data::DataFuture<T>) -> anyhow::Result<T> {
    let waker = std::task::Waker::from(Arc::new(Unpark(std::thread::current())));
    loop {
        if let std::task::Poll::Ready(value) = future.as_mut().poll(&mut std::task::Context::from_waker(&waker)) {
            return value;
        }
        std::thread::park();
    }
}

fn leftovers(dir: &Path) -> Vec<String> {
    let mut names = Vec::new();
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        names.push(entry.file_name().to_string_lossy().into_owned());
    }
    names.sort();
    names
}

#[test]
fn main_keeps_its_models_in_user_data_dictation() {
    let dir = catalog::models_dir(Some(Path::new("/tmp/milagre-profile"))).expect("dir");
    assert_eq!(dir, Path::new("/tmp/milagre-profile/dictation"));
    let models = catalog::desktop();
    let ids: Vec<&str> = models.iter().map(|model| model.id.as_str()).collect();
    assert_eq!(ids, ["large-v3-turbo", "medium-en", "parakeet-v3", "small", "base"]);
    let sizes: Vec<u64> = models.iter().map(Model::size).collect();
    assert_eq!(sizes, [574_041_195, 539_225_533, 670_576_784, 190_085_487, 59_707_625]);
    assert_eq!(models[0].files[0].file, "ggml-large-v3-turbo-q5_0.bin");
    assert_eq!(models[2].files[3].file, "parakeet-tdt-0.6b-v3/tokens.txt");
    assert!(models[4].files[0].url.ends_with("/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base-q5_1.bin"));
}

#[test]
fn a_download_lands_verified_and_reports_its_bytes() {
    let temp = TempDir::new("speech-download");
    let files: [(&str, &[u8]); 2] = [("one.bin", BODY), ("nested/two.txt", b"tokens")];
    let (fetch, go) = gated(&files);
    let (host, _, _) = speech(temp.path(), vec![model("m", &files)], fetch);
    let before = host.generation();
    let answer = host.download("m");
    assert!(host.status()[0].received.is_some(), "downloading");
    for _ in 0..8 {
        let _ = go.send(());
    }
    assert_eq!(answer.wait(), Ok(()));
    assert_eq!(host.status(), [ModelState { id: "m".into(), ready: true, size: BODY.len() as u64 + 6, received: None }]);
    assert!(host.generation() > before);
    assert_eq!(std::fs::read(temp.path().join("one.bin")).expect("file"), BODY);
    assert_eq!(leftovers(temp.path()), ["nested", "one.bin"]);
    assert_eq!(host.download("m").wait(), Ok(()), "a downloaded model answers at once");
}

#[test]
fn a_model_is_ready_only_at_its_exact_size() {
    let temp = TempDir::new("speech-ready");
    let files: [(&str, &[u8]); 1] = [("one.bin", BODY)];
    let (host, _, fetch) = speech(temp.path(), vec![model("m", &files)], serving(&files));
    temp.file("one.bin", &BODY[1..]);
    assert!(!host.status()[0].ready);
    assert_eq!(host.download("m").wait(), Ok(()));
    assert!(host.status()[0].ready);
    assert_eq!(fetch.calls.load(Ordering::SeqCst), 1);
}

#[test]
fn a_damaged_or_refused_download_leaves_nothing() {
    let temp = TempDir::new("speech-damaged");
    let files: [(&str, &[u8]); 1] = [("one.bin", BODY)];
    let mut wrong = model("m", &files);
    wrong.files[0].sha256 = sha(b"something else");
    let (host, _, _) = speech(temp.path(), vec![wrong], serving(&files));
    assert_eq!(host.download("m").wait(), Err("The speech model download was damaged. Try again.".into()));
    assert!(leftovers(temp.path()).is_empty());
    let refused = FakeFetch { status: Some(404), ..serving(&files) };
    let (host, _, _) = speech(temp.path(), vec![model("m", &files)], refused);
    assert_eq!(host.download("m").wait(), Err("The speech model didn't download (HTTP 404).".into()));
    assert_eq!(host.status()[0], ModelState { id: "m".into(), ready: false, size: BODY.len() as u64, received: None });
    assert!(leftovers(temp.path()).is_empty());
    assert_eq!(host.download("nope").wait(), Err("There is no speech model named nope.".into()));
}

#[test]
fn a_second_call_joins_the_running_download_and_cancel_stops_it() {
    let temp = TempDir::new("speech-cancel");
    let files: [(&str, &[u8]); 1] = [("one.bin", BODY)];
    let (fetch, go) = gated(&files);
    let (host, _, fetch) = speech(temp.path(), vec![model("m", &files)], fetch);
    let first = host.download("m");
    let second = host.download("m");
    host.cancel("m");
    let _ = go.send(());
    assert_eq!(first.wait(), Err(super::download::CANCELLED.into()));
    assert_eq!(second.wait(), Err(super::download::CANCELLED.into()));
    assert_eq!(fetch.calls.load(Ordering::SeqCst), 1);
    assert!(!host.status()[0].ready);
    assert!(leftovers(temp.path()).is_empty());
}

#[test]
fn removing_a_model_unloads_it_and_deletes_its_files() {
    let temp = TempDir::new("speech-remove");
    let files: [(&str, &[u8]); 1] = [("one.bin", BODY)];
    temp.file("one.bin", BODY);
    let (host, loads, _) = speech(temp.path(), vec![model("m", &files)], FakeFetch::default());
    assert_eq!(host.prepare("m"), Ok(()));
    assert_eq!(host.loaded().as_deref(), Some("m"));
    assert_eq!(host.remove("m"), Ok(()));
    assert_eq!(host.loaded(), None);
    assert!(!host.status()[0].ready);
    assert_eq!(loads.load(Ordering::SeqCst), 1);
}

#[test]
fn the_recognizer_loads_once_skips_silence_and_goes_after_idle_minutes() {
    let temp = TempDir::new("speech-transcribe");
    let files: [(&str, &[u8]); 1] = [("one.bin", BODY)];
    temp.file("one.bin", BODY);
    let (host, loads, _) = speech(temp.path(), vec![model("m", &files)], FakeFetch::default());
    assert_eq!(host.transcribe("m", &[4000; 1000], "en", ""), Ok(String::new()), "under 3200 bytes");
    assert_eq!(host.transcribe("m", &[0; 16000], "en", ""), Ok(String::new()), "silence");
    assert_eq!(loads.load(Ordering::SeqCst), 0);
    assert_eq!(host.prepare("m"), Ok(()));
    assert_eq!(host.transcribe("m", &[4000; 16000], "pt", "Milagre."), Ok("16000 samples in pt after Milagre.".into()));
    assert_eq!(loads.load(Ordering::SeqCst), 1);
    host.release_idle(std::time::Instant::now());
    assert_eq!(host.loaded().as_deref(), Some("m"));
    host.release_idle(std::time::Instant::now() + super::IDLE_RELEASE);
    assert_eq!(host.loaded(), None);
}

#[test]
fn parakeet_downloads_but_does_not_transcribe_here() {
    let temp = TempDir::new("speech-parakeet");
    let files: [(&str, &[u8]); 1] = [("parakeet/tokens.txt", b"tokens")];
    temp.file("parakeet/tokens.txt", b"tokens");
    let parakeet = Model { engine: Engine::Parakeet, ..model("parakeet-v3", &files) };
    let (host, _, _) = speech(temp.path(), vec![parakeet], FakeFetch::default());
    assert!(host.status()[0].ready);
    assert!(host.transcribe("parakeet-v3", &[4000; 16000], "auto", "").is_err_and(|message| message.contains("Parakeet")));
}

#[test]
fn the_window_reaches_it_through_main_s_methods() {
    let temp = TempDir::new("speech-call");
    let files: [(&str, &[u8]); 1] = [("one.bin", BODY)];
    let (host, _, _) = speech(temp.path(), vec![model("m", &files)], serving(&files));
    let status = block_on(host.call("app:dictation-status", &serde_json::json!([]))).expect("status");
    assert_eq!(status, serde_json::json!([{ "id": "m", "ready": false, "size": BODY.len(), "received": null }]));
    block_on(host.call("app:dictation-download", &serde_json::json!(["m"]))).expect("download");
    assert!(host.status()[0].ready);
    block_on(host.call("app:dictation-remove", &serde_json::json!(["m"]))).expect("remove");
    assert!(!host.status()[0].ready);
}
