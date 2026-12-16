//! `voice-stream.ts`: a take's microphone audio cut into phrases at pauses (and at 30 seconds), each sent to the
//! recognizer while the user still talks, so the words show as they speak. One recognition runs at a time; Stop
//! reuses a result when no speech came after it.
//!
//! Main's version is async. This one is a plain state machine its driver steps: [`Stream::append`] audio,
//! take the next [`Job`], run the recognizer and hand back [`Stream::complete`]. A thread drives it in the app, the
//! tests drive it in place.

pub const SAMPLE_RATE: usize = 16_000;
const FRAME: usize = 1600;
const PAUSE: usize = 2 * SAMPLE_RATE;
const PRE_ROLL: usize = 4800;
const TAIL: usize = 4800;
const MIN_SPEECH_FRAMES: usize = 2;
const MAX_SEGMENT: usize = 30 * SAMPLE_RATE;
const OVERLAP: usize = 8000;
const LIMIT: usize = 300 * SAMPLE_RATE;
const ABOVE_FLOOR_DB: f64 = 12.0;
const SILENCE_DB: f64 = -58.0;
const LOUD_DB: f64 = -40.0;
const FLOOR_RISE_DB: f64 = 0.05;

#[derive(Debug)]
struct Segment {
    samples: Vec<i16>,
    speech_end: usize,
    speech_frames: usize,
    decoded: usize,
    text: String,
    sealed: bool,
    overlap: bool,
    id: u64,
}

impl Segment {
    fn new(samples: Vec<i16>, id: u64, overlap: bool) -> Segment {
        let speech_end = if overlap { samples.len() } else { 0 };
        Segment { samples, speech_end, speech_frames: 0, decoded: 0, text: String::new(), sealed: false, overlap, id }
    }
}

/// The level of 16-bit samples in dB.
pub fn level_db(frame: &[i16]) -> f64 {
    let sum: f64 = frame.iter().map(|&s| (f64::from(s) / 32768.0).powi(2)).sum();
    let mean = sum / frame.len().max(1) as f64;
    10.0 * if mean > 0.0 { mean.log10() } else { -16.0 }
}

/// The speech gate: whether a 100 ms frame holds speech, judged against the noise floor it learns as the take goes.
#[derive(Debug)]
struct Gate {
    floor: f64,
}

impl Gate {
    fn speaking(&mut self, frame: &[i16]) -> bool {
        let level = level_db(frame);
        self.floor = if level < self.floor { level } else { level.min(self.floor + FLOOR_RISE_DB) };
        level > LOUD_DB.min(SILENCE_DB.max(self.floor + ABOVE_FLOOR_DB))
    }
}

/// One recognition to run: the audio of a phrase so far, and how far into it the speech reaches.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Job {
    pub pcm: Vec<i16>,
    segment: u64,
    through: usize,
}

/// A take's audio and what the recognizer made of it.
#[derive(Debug)]
pub struct Stream {
    segments: Vec<Segment>,
    open: Option<u64>,
    stopped: bool,
    cancelled: bool,
    received: usize,
    pre_roll: Vec<Vec<i16>>,
    gate: Gate,
    next_id: u64,
}

impl Default for Stream {
    fn default() -> Stream {
        Stream {
            segments: Vec::new(),
            open: None,
            stopped: false,
            cancelled: false,
            received: 0,
            pre_roll: Vec::new(),
            gate: Gate { floor: -70.0 },
            next_id: 0,
        }
    }
}

fn normalized(word: &str) -> String {
    word.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

fn transcript_of<'a>(segments: impl IntoIterator<Item = &'a Segment>) -> String {
    let mut words: Vec<&str> = Vec::new();
    for segment in segments {
        if segment.text.is_empty() {
            continue;
        }
        let next: Vec<&str> = segment.text.split_whitespace().collect();
        let mut skip = 0;
        if segment.overlap {
            for count in 1..=12.min(words.len()).min(next.len()) {
                let tail = &words[words.len() - count..];
                if next[..count].iter().zip(tail).all(|(a, b)| normalized(a) == normalized(b)) {
                    skip = count;
                }
            }
        }
        words.extend_from_slice(&next[skip..]);
    }
    words.join(" ")
}

impl Stream {
    pub fn new() -> Stream {
        Stream::default()
    }

    fn position(&self, id: u64) -> Option<usize> {
        self.segments.iter().position(|segment| segment.id == id)
    }

    fn seal(&mut self, id: u64) {
        let Some(at) = self.position(id) else { return };
        let segment = &mut self.segments[at];
        segment.sealed = true;
        if segment.speech_frames < MIN_SPEECH_FRAMES && !segment.overlap {
            self.segments.remove(at);
        }
    }

    fn open_segment(&mut self, samples: Vec<i16>, overlap: bool) -> u64 {
        self.next_id += 1;
        let id = self.next_id;
        self.segments.push(Segment::new(samples, id, overlap));
        self.open = Some(id);
        id
    }

    /// Takes 16 kHz mono samples, capped at the five-minute recording limit.
    pub fn append(&mut self, pcm: &[i16]) {
        if self.stopped || self.cancelled {
            return;
        }
        let pcm = &pcm[..pcm.len().min(LIMIT.saturating_sub(self.received))];
        self.received += pcm.len();
        for frame in pcm.chunks(FRAME) {
            let speech = self.gate.speaking(frame);
            let id = match self.open {
                Some(id) => id,
                None if !speech => {
                    self.pre_roll.push(frame.to_vec());
                    let mut length: usize = self.pre_roll.iter().map(Vec::len).sum();
                    while length - self.pre_roll[0].len() >= PRE_ROLL {
                        length -= self.pre_roll.remove(0).len();
                    }
                    continue;
                }
                None => {
                    let pre_roll: Vec<i16> = std::mem::take(&mut self.pre_roll).concat();
                    self.open_segment(pre_roll, false)
                }
            };
            let Some(at) = self.position(id) else { continue };
            let segment = &mut self.segments[at];
            segment.samples.extend_from_slice(frame);
            if speech {
                segment.speech_end = segment.samples.len();
                segment.speech_frames += 1;
            }
            if segment.samples.len() - segment.speech_end >= PAUSE {
                self.open = None;
                self.seal(id);
            } else if segment.samples.len() >= MAX_SEGMENT {
                let tail = segment.samples[segment.samples.len() - OVERLAP..].to_vec();
                self.seal(id);
                self.open_segment(tail, true);
            }
        }
    }

    fn pending(&self) -> Option<&Segment> {
        self.segments.iter().find(|segment| {
            segment.speech_end > segment.decoded
                && (segment.overlap || segment.speech_frames >= MIN_SPEECH_FRAMES)
                && (self.stopped || segment.sealed || segment.speech_end - segment.decoded >= SAMPLE_RATE)
        })
    }

    /// The next recognition to run, if any audio waits for one.
    pub fn next_job(&self) -> Option<Job> {
        if self.cancelled {
            return None;
        }
        let segment = self.pending()?;
        let through = segment.speech_end;
        let end = segment.samples.len().min(through + TAIL);
        Some(Job { pcm: segment.samples[..end].to_vec(), segment: segment.id, through })
    }

    /// Records what the recognizer heard for `job`; true when the transcript changed hands (a partial to show).
    pub fn complete(&mut self, job: &Job, text: &str) -> bool {
        if self.cancelled {
            return false;
        }
        let Some(at) = self.position(job.segment) else { return false };
        let segment = &mut self.segments[at];
        segment.text = text.trim().to_string();
        segment.decoded = job.through;
        true
    }

    /// The words heard so far.
    pub fn transcript(&self) -> String {
        if self.cancelled { String::new() } else { transcript_of(&self.segments) }
    }

    /// How many leading bytes of [`Stream::transcript`] can no longer change: the sealed, fully decoded segments
    /// from the start, and the space after them.
    pub fn settled(&self) -> usize {
        let count = self.segments.iter().take_while(|segment| segment.sealed && segment.decoded >= segment.speech_end).count();
        if count == 0 {
            return 0;
        }
        let full = self.transcript();
        let mut settled = transcript_of(&self.segments[..count]).len().min(full.len());
        while full.as_bytes().get(settled) == Some(&b' ') {
            settled += 1;
        }
        settled
    }

    /// Stop: what is left to recognize runs, however short.
    pub fn stop(&mut self) {
        self.stopped = true;
    }

    pub fn stopped(&self) -> bool {
        self.stopped
    }

    /// Discards the take: no partial or result comes after.
    pub fn cancel(&mut self) {
        self.cancelled = true;
        self.open = None;
        self.segments.clear();
    }

    pub fn cancelled(&self) -> bool {
        self.cancelled
    }

    /// After Stop, whether every phrase is recognized, so [`Stream::transcript`] is the take's text.
    pub fn finished(&self) -> bool {
        self.cancelled || (self.stopped && self.pending().is_none())
    }
}

/// `createDictationResampler`: float audio at any rate and channel count, averaged down to 16 kHz mono 16-bit,
/// independent of how the input is cut into buffers.
#[derive(Debug, Default)]
pub struct Resampler {
    sum: f64,
    weight: f64,
    rate: u32,
}

impl Resampler {
    pub fn push(&mut self, data: &[f32], rate: u32, channels: usize) -> Vec<i16> {
        if rate == 0 || channels == 0 {
            return Vec::new();
        }
        if rate != self.rate {
            *self = Resampler { rate, ..Resampler::default() };
        }
        let step = SAMPLE_RATE as f64 / f64::from(rate);
        let mut out = Vec::with_capacity((data.len() as f64 * step / channels as f64) as usize + 1);
        for frame in data.chunks_exact(channels) {
            let mono: f64 = frame.iter().map(|&v| f64::from(v) / channels as f64).sum();
            let mut left = step;
            while left > 1e-9 {
                let part = (1.0 - self.weight).min(left);
                self.sum += mono * part;
                self.weight += part;
                left -= part;
                if self.weight >= 1.0 - 1e-9 {
                    out.push((self.sum.clamp(-1.0, 1.0) * 32767.0 + 0.5).floor() as i16);
                    self.sum = 0.0;
                    self.weight = 0.0;
                }
            }
        }
        out
    }
}

#[cfg(test)]
mod tests;
