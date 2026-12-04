//! `SPEECH_MODELS.desktop`'s files: what each speech model downloads, from where, and the hash it must have, so a
//! model main already downloaded is found where main left it.

use std::path::{Path, PathBuf};

/// The engine that reads a model's files.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Engine {
    Whisper,
    Parakeet,
}

/// One file of a model, relative to the models folder.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ModelFile {
    pub file: String,
    pub size: u64,
    pub sha256: String,
    pub url: String,
}

/// A speech model: its id, engine and files.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Model {
    pub id: String,
    pub engine: Engine,
    pub english: bool,
    pub files: Vec<ModelFile>,
}

impl Model {
    pub fn size(&self) -> u64 {
        self.files.iter().map(|file| file.size).sum()
    }
}

const WHISPER_REVISION: &str = "5359861c739e955e79d9a303bcbc70fb988958b1";
const PARAKEET_REPO: &str = "csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8";
const PARAKEET_REVISION: &str = "ed5d745623472f97cfc2e6c2916ee248798fc5a8";

fn whisper(id: &str, file: &str, size: u64, sha256: &str, english: bool) -> Model {
    let url = format!("https://huggingface.co/ggerganov/whisper.cpp/resolve/{WHISPER_REVISION}/{file}");
    Model {
        id: id.into(),
        engine: Engine::Whisper,
        english,
        files: vec![ModelFile { file: file.into(), size, sha256: sha256.into(), url }],
    }
}

fn parakeet() -> Model {
    let files = [
        ("encoder.int8.onnx", 652_282_294, "1afbe69c1ffdabee94755f42e4daf1d93549131a3da11356bda84fcef0f2c479"),
        ("decoder.int8.onnx", 11_845_274, "0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5"),
        ("joiner.int8.onnx", 6_355_277, "cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98"),
        ("tokens.txt", 93_939, "d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d"),
    ];
    Model {
        id: "parakeet-v3".into(),
        engine: Engine::Parakeet,
        english: false,
        files: files
            .into_iter()
            .map(|(name, size, sha256)| ModelFile {
                file: format!("parakeet-tdt-0.6b-v3/{name}"),
                size,
                sha256: sha256.into(),
                url: format!("https://huggingface.co/{PARAKEET_REPO}/resolve/{PARAKEET_REVISION}/{name}"),
            })
            .collect(),
    }
}

/// `SPEECH_MODELS.desktop`, the default first.
pub fn desktop() -> Vec<Model> {
    vec![
        whisper(
            "large-v3-turbo",
            "ggml-large-v3-turbo-q5_0.bin",
            574_041_195,
            "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2",
            false,
        ),
        whisper(
            "medium-en",
            "ggml-medium.en-q5_0.bin",
            539_225_533,
            "76733e26ad8fe1c7a5bf7531a9d41917b2adc0f20f2e4f5531688a8c6cd88eb0",
            true,
        ),
        parakeet(),
        whisper("small", "ggml-small-q5_1.bin", 190_085_487, "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb", false),
        whisper("base", "ggml-base-q5_1.bin", 59_707_625, "422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898", false),
    ]
}

/// Main's models folder, `<userData>/dictation`: the throwaway data folder `profile` names, else Milagre's own.
pub fn models_dir(profile: Option<&Path>) -> Option<PathBuf> {
    let data = match profile {
        Some(profile) => profile.to_path_buf(),
        None => PathBuf::from(std::env::var_os("HOME")?).join("Library/Application Support/Milagre"),
    };
    Some(data.join("dictation"))
}

/// Whether every file of `model` is in `dir` at its exact size.
pub fn ready(dir: &Path, model: &Model) -> bool {
    model.files.iter().all(|file| present(dir, file))
}

pub fn present(dir: &Path, file: &ModelFile) -> bool {
    std::fs::metadata(dir.join(&file.file)).is_ok_and(|meta| meta.len() == file.size)
}
