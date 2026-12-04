//! Turning a pulled frame into pixels on screen. A JPEG or PNG decodes into the viewer's [`rune::Pixels`]; H.264
//! (`video/avcc` batches) decodes through VideoToolbox ([`crate::platform::video`]) into its [`rune::NativeSurface`].
//! Both hand the new picture to the windows showing it without running the view, so streaming never lays the window
//! out again. With a source that wakes the window (the daemon) a thread per viewer decodes and reports back; with the
//! fixture the frame decodes in place, so scenes and tests are deterministic.

use std::sync::Arc;
use std::sync::mpsc::{Receiver, Sender, channel};

use base64::Engine;
use rune::{NativeSurface, Pixels};
use serde_json::Value;

use crate::data::DataSource;
use crate::platform::video;

/// The longest frame payload the receiver takes (`validData`).
const MAX_DATA: usize = 2_796_204;

pub const INVALID_IMAGE: &str = "Invalid simulator frame data.";
pub const UNDISPLAYABLE: &str = "The simulator frame could not be displayed.";
pub const UNDECODABLE: &str = "The simulator video could not be decoded. Retry to reconnect.";

/// One frame to decode: the viewer's epoch, its place in the stream and the status that came with it.
pub struct Job {
    pub epoch: u64,
    pub sequence: u64,
    pub video: bool,
    pub data: String,
    pub status: Value,
}

/// A decoded frame: `Ok(true)` once it is on screen, `Ok(false)` for video still waiting for a keyframe.
#[derive(Debug)]
pub struct Done {
    pub epoch: u64,
    pub sequence: u64,
    pub video: bool,
    pub status: Value,
    pub outcome: Result<bool, String>,
}

/// What draws the stream: the image the view shows for pictures, the surface it shows for video.
#[derive(Clone, Default)]
pub struct Screen {
    pub pixels: Pixels,
    pub surface: NativeSurface,
}

impl std::fmt::Debug for Screen {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Screen")
    }
}

/// A decoder drawing into one [`Screen`].
pub struct Core {
    screen: Screen,
    decoder: video::Decoder,
    pushed: u64,
}

fn bytes(data: &str, invalid: &str) -> Result<Vec<u8>, String> {
    if data.len() > MAX_DATA {
        return Err(invalid.to_owned());
    }
    base64::engine::general_purpose::STANDARD.decode(data).map_err(|_| invalid.to_owned())
}

impl Core {
    pub fn new(screen: Screen) -> Core {
        Core { screen, decoder: video::Decoder::default(), pushed: 0 }
    }

    pub fn run(&mut self, job: Job) -> Done {
        let outcome = if job.video { self.video(&job.data) } else { self.image(&job.data) };
        Done { epoch: job.epoch, sequence: job.sequence, video: job.video, status: job.status, outcome }
    }

    fn image(&mut self, data: &str) -> Result<bool, String> {
        let bytes = bytes(data, INVALID_IMAGE)?;
        let picture = image::load_from_memory(&bytes).map_err(|_| UNDISPLAYABLE.to_owned())?.to_rgba8();
        let (width, height) = picture.dimensions();
        self.screen.pixels.set(width, height, picture.into_raw());
        Ok(true)
    }

    fn video(&mut self, data: &str) -> Result<bool, String> {
        let bytes = bytes(data, video::INVALID)?;
        let Some(picture) = self.decoder.decode(&bytes).map_err(|_| UNDECODABLE.to_owned())? else { return Ok(false) };
        self.pushed += 1;
        self.screen.surface.push(picture, self.pushed).map_err(|_| UNDECODABLE.to_owned())?;
        Ok(true)
    }
}

/// One viewer's decoder: in place, or on its own thread.
pub enum Worker {
    Inline(Box<Core>),
    Thread { jobs: Sender<Job>, done: Receiver<Done> },
}

impl std::fmt::Debug for Worker {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Worker::Inline(_) => "Worker::Inline",
            Worker::Thread { .. } => "Worker::Thread",
        })
    }
}

impl Worker {
    /// A decoder drawing into `screen`: on a thread that wakes the window through `source` when the source can,
    /// else in place.
    pub fn new(screen: Screen, source: &Arc<dyn DataSource>) -> Worker {
        if !source.wakes_window() {
            return Worker::Inline(Box::new(Core::new(screen)));
        }
        let (jobs, inbox) = channel::<Job>();
        let (report, done) = channel::<Done>();
        let source = source.clone();
        let mut core = Core::new(screen.clone());
        let spawned = std::thread::Builder::new().name("simulator-decode".into()).spawn(move || {
            while let Ok(job) = inbox.recv() {
                if report.send(core.run(job)).is_err() {
                    break;
                }
                source.terminal_wake();
            }
        });
        match spawned {
            Ok(_) => Worker::Thread { jobs, done },
            Err(_) => Worker::Inline(Box::new(Core::new(screen))),
        }
    }

    /// Decodes `job`: the answer at once in place, else later from [`Worker::finished`].
    pub fn decode(&mut self, job: Job) -> Option<Done> {
        match self {
            Worker::Inline(core) => Some(core.run(job)),
            Worker::Thread { jobs, .. } => jobs.send(job).err().map(|failed| {
                let job = failed.0;
                let message = if job.video { UNDECODABLE } else { UNDISPLAYABLE };
                Done { epoch: job.epoch, sequence: job.sequence, video: job.video, status: job.status, outcome: Err(message.to_owned()) }
            }),
        }
    }

    /// The frames the thread finished since the last look.
    pub fn finished(&self) -> Vec<Done> {
        match self {
            Worker::Inline(_) => Vec::new(),
            Worker::Thread { done, .. } => done.try_iter().collect(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png(width: u32, height: u32) -> String {
        let rgba = vec![200; (width * height * 4) as usize];
        let mut out = Vec::new();
        let image = image::RgbaImage::from_raw(width, height, rgba).expect("an image");
        image.write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Png).expect("a PNG");
        base64::engine::general_purpose::STANDARD.encode(out)
    }

    fn job(data: String, video: bool) -> Job {
        Job { epoch: 1, sequence: 1, video, data, status: Value::Null }
    }

    #[test]
    fn a_picture_lands_in_the_pixels() {
        let screen = Screen::default();
        let mut core = Core::new(screen.clone());
        assert_eq!(core.run(job(png(6, 4), false)).outcome, Ok(true));
        assert_eq!(screen.pixels.size(), (6, 4));
    }

    #[test]
    fn bad_payloads_fail_with_mains_words() {
        let mut core = Core::new(Screen::default());
        let mut outcome = |data: &str, video| core.run(job(data.to_owned(), video)).outcome;
        assert_eq!(outcome("not base64!", false), Err(INVALID_IMAGE.to_owned()));
        assert_eq!(outcome("aGVsbG8=", false), Err(UNDISPLAYABLE.to_owned()));
        assert_eq!(outcome("not base64!", true), Err(video::INVALID.to_owned()));
        assert_eq!(outcome(&"A".repeat(MAX_DATA + 4), false), Err(INVALID_IMAGE.to_owned()));
    }

    #[test]
    fn a_thread_decodes_and_reports_back() {
        let screen = Screen::default();
        let (jobs, inbox) = channel::<Job>();
        let (report, done) = channel::<Done>();
        let mut core = Core::new(screen.clone());
        let thread = std::thread::spawn(move || {
            while let Ok(job) = inbox.recv() {
                let _ = report.send(core.run(job));
            }
        });
        let mut worker = Worker::Thread { jobs, done };
        assert!(worker.decode(job(png(3, 2), false)).is_none(), "the answer comes later");
        let Worker::Thread { done, jobs } = worker else { unreachable!() };
        let finished = done.recv().expect("the thread reports");
        drop(jobs);
        thread.join().expect("the thread ends with its jobs");
        assert_eq!((finished.outcome, screen.pixels.size()), (Ok(true), (3, 2)));
    }
}
