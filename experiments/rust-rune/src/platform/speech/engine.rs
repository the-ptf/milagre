//! Whisper through whisper.cpp (`whisper-rs`, Metal), as `openWhisper` in `electron/dictation.cjs` drives
//! `@fugood/whisper.node`: the model's one file, the GPU, temperature 0, one thread fewer than the cores (at most 8),
//! and its output cleaned by [`whisper_text`].

use std::path::Path;

use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters, WhisperState};

use super::Recognizer;
use super::catalog::Model;
use crate::logic::dictation::text::whisper_text;

struct Whisper {
    state: WhisperState,
    _context: WhisperContext,
}

fn threads() -> i32 {
    let cores = std::thread::available_parallelism().map_or(1, |cores| cores.get()) as i32;
    (cores - 1).clamp(1, 8)
}

pub fn open(dir: &Path, model: &Model) -> Result<Box<dyn Recognizer>, String> {
    whisper_rs::install_logging_hooks();
    let file = model.files.first().ok_or("The speech model has no file.")?;
    let path = dir.join(&file.file);
    let path = path.to_str().ok_or("The speech model's folder has a name Whisper can't read.")?;
    let mut params = WhisperContextParameters::default();
    params.use_gpu(true);
    let context = WhisperContext::new_with_params(path, params).map_err(|error| error.to_string())?;
    let state = context.create_state().map_err(|error| error.to_string())?;
    Ok(Box::new(Whisper { state, _context: context }))
}

impl Recognizer for Whisper {
    fn transcribe(&mut self, pcm: &[i16], language: &str, prompt: &str) -> Result<String, String> {
        let audio: Vec<f32> = pcm.iter().map(|&sample| f32::from(sample) / 32768.0).collect();
        let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
        params.set_language(Some(language));
        if !prompt.is_empty() {
            params.set_initial_prompt(prompt);
        }
        params.set_temperature(0.0);
        params.set_n_threads(threads());
        params.set_print_special(false);
        params.set_print_progress(false);
        params.set_print_realtime(false);
        params.set_print_timestamps(false);
        self.state.full(params, &audio).map_err(|error| error.to_string())?;
        let segments: Vec<String> = (0..self.state.full_n_segments())
            .filter_map(|index| self.state.get_segment(index))
            .map(|segment| segment.to_str_lossy().map(|text| text.into_owned()).unwrap_or_default())
            .collect();
        Ok(whisper_text(&segments.concat(), &segments, prompt))
    }
}
