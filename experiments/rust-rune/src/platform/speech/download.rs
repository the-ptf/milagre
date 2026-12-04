//! A model's download (`download` in `electron/dictation.cjs`): each missing file into a `.part` file beside it,
//! hashed as it arrives, renamed into place once its SHA-256 matches. Cancelling, a failed request or a damaged file
//! leaves no `.part` behind.

use std::fs::File;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

use sha2::{Digest, Sha256};

use super::catalog::{Model, present};

/// Why a request gave no body.
#[derive(Debug, PartialEq, Eq)]
pub enum FetchError {
    Status(u16),
    Other(String),
}

/// GETs a URL, handing each chunk of its body to a sink that answers whether to go on.
pub trait Fetch: Send + Sync {
    fn get(&self, url: &str, sink: &mut dyn FnMut(&[u8]) -> bool) -> Result<(), FetchError>;
}

/// The network, through `ureq`.
pub struct Http;

impl Fetch for Http {
    fn get(&self, url: &str, sink: &mut dyn FnMut(&[u8]) -> bool) -> Result<(), FetchError> {
        let response = ureq::get(url).call().map_err(|error| match error {
            ureq::Error::StatusCode(code) => FetchError::Status(code),
            other => FetchError::Other(other.to_string()),
        })?;
        let mut body = response.into_body().into_reader();
        let mut buffer = vec![0u8; 256 * 1024];
        loop {
            let read = body.read(&mut buffer).map_err(|error| FetchError::Other(error.to_string()))?;
            if read == 0 || !sink(&buffer[..read]) {
                return Ok(());
            }
        }
    }
}

pub const CANCELLED: &str = "The download was cancelled.";
const DAMAGED: &str = "The speech model download was damaged. Try again.";

fn status_error(status: u16) -> String {
    format!("The speech model didn't download (HTTP {status}).")
}

/// Downloads `model`'s missing files into `dir`, adding every byte to `received` (files already there count whole)
/// and calling `progress` after each chunk; stops when `cancel` is set.
pub fn run(
    dir: &Path,
    model: &Model,
    fetch: &dyn Fetch,
    received: &AtomicU64,
    cancel: &AtomicBool,
    progress: &dyn Fn(),
) -> Result<(), String> {
    for file in &model.files {
        if present(dir, file) {
            received.fetch_add(file.size, Ordering::Relaxed);
            continue;
        }
        let target = dir.join(&file.file);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let partial = target.with_file_name(format!("{}.{}.part", file_name(&target), unique()));
        let result = fetch_file(&partial, &file.url, &file.sha256, fetch, received, cancel, progress)
            .and_then(|()| std::fs::rename(&partial, &target).map_err(|error| error.to_string()));
        drop(std::fs::remove_file(&partial));
        result?;
    }
    Ok(())
}

fn fetch_file(
    partial: &Path,
    url: &str,
    sha256: &str,
    fetch: &dyn Fetch,
    received: &AtomicU64,
    cancel: &AtomicBool,
    progress: &dyn Fn(),
) -> Result<(), String> {
    let mut out = File::create(partial).map_err(|error| error.to_string())?;
    let mut hash = Sha256::new();
    let mut failed = None;
    let fetched = fetch.get(url, &mut |chunk| {
        if cancel.load(Ordering::Relaxed) {
            return false;
        }
        if let Err(error) = out.write_all(chunk) {
            failed = Some(error.to_string());
            return false;
        }
        hash.update(chunk);
        received.fetch_add(chunk.len() as u64, Ordering::Relaxed);
        progress();
        true
    });
    match fetched {
        Err(FetchError::Status(status)) => return Err(status_error(status)),
        Err(FetchError::Other(message)) => return Err(message),
        Ok(()) => {}
    }
    if cancel.load(Ordering::Relaxed) {
        return Err(CANCELLED.into());
    }
    if let Some(message) = failed {
        return Err(message);
    }
    out.flush().map_err(|error| error.to_string())?;
    let digest: String = hash.finalize().iter().map(|byte| format!("{byte:02x}")).collect();
    if digest != sha256 { Err(DAMAGED.into()) } else { Ok(()) }
}

fn file_name(path: &Path) -> String {
    path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default()
}

fn unique() -> String {
    static COUNT: AtomicU64 = AtomicU64::new(0);
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |time| time.as_nanos());
    format!("{}-{nanos:x}-{}", std::process::id(), COUNT.fetch_add(1, Ordering::Relaxed))
}
