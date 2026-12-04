//! `voice-stream.test.ts` and the streaming half of `voice-take.test.ts`, driven in place.

use super::{Job, Resampler, SAMPLE_RATE, Stream};

fn speech(seconds: f64, value: i16) -> Vec<i16> {
    vec![value; (SAMPLE_RATE as f64 * seconds).round() as usize]
}

fn voice(seconds: f64) -> Vec<i16> {
    speech(seconds, 4000)
}

fn silence(seconds: f64) -> Vec<i16> {
    speech(seconds, 0)
}

/// Runs every job waiting, answering each with `answer`; the partials it would show, as (text, settled).
fn run(stream: &mut Stream, mut answer: impl FnMut(&Job) -> String) -> Vec<(String, usize)> {
    let mut partials = Vec::new();
    while let Some(job) = stream.next_job() {
        let text = answer(&job);
        if stream.complete(&job, &text) {
            partials.push((stream.transcript(), stream.settled()));
        }
    }
    partials
}

fn finish(stream: &mut Stream, answer: impl FnMut(&Job) -> String) -> String {
    stream.stop();
    run(stream, answer);
    assert!(stream.finished());
    stream.transcript()
}

#[test]
fn speech_shows_before_stop_and_stop_reuses_the_finished_recognition() {
    let mut stream = Stream::new();
    let mut calls = Vec::new();
    stream.append(&voice(1.0));
    let partials = run(&mut stream, |job| {
        calls.push(job.pcm.len() * 2);
        "Corrija o Milagre.".into()
    });
    assert_eq!(partials.iter().map(|p| p.0.as_str()).collect::<Vec<_>>(), ["Corrija o Milagre."]);
    stream.append(&silence(1.0));
    assert_eq!(
        finish(&mut stream, |job| {
            calls.push(job.pcm.len() * 2);
            "Corrija o Milagre.".into()
        }),
        "Corrija o Milagre."
    );
    assert_eq!(calls.len(), 1, "no second recognition after Stop");
}

#[test]
fn slow_recognition_takes_the_newest_audio_in_one_go() {
    let mut stream = Stream::new();
    stream.append(&voice(1.0));
    let first = stream.next_job().expect("one second of speech asks for a partial");
    stream.append(&voice(1.0));
    stream.append(&voice(1.0));
    stream.append(&voice(1.0));
    stream.stop();
    stream.complete(&first, "um");
    let mut lengths = vec![first.pcm.len() * 2];
    run(&mut stream, |job| {
        lengths.push(job.pcm.len() * 2);
        "um dois três quatro".into()
    });
    assert_eq!(stream.transcript(), "um dois três quatro");
    assert_eq!(lengths, [32000, 128000]);
}

#[test]
fn a_short_last_syllable_is_recognized_after_stop() {
    let mut stream = Stream::new();
    stream.append(&voice(0.2));
    assert!(stream.next_job().is_none(), "under the live threshold");
    let mut bytes = 0;
    assert_eq!(
        finish(&mut stream, |job| {
            bytes = job.pcm.len() * 2;
            "sim".into()
        }),
        "sim"
    );
    assert_eq!(bytes, 6400);
}

#[test]
fn long_pauses_end_phrases_and_keep_repeated_words() {
    let mut stream = Stream::new();
    let mut words = vec!["sim".to_string(), "sim, faça isso".to_string()].into_iter();
    stream.append(&voice(1.0));
    run(&mut stream, |_| words.next().unwrap_or_default());
    stream.append(&silence(2.5));
    stream.append(&voice(1.0));
    assert_eq!(finish(&mut stream, |_| words.next().unwrap_or_default()), "sim sim, faça isso");
}

#[test]
fn a_thinking_pause_stays_inside_its_phrase() {
    let mut stream = Stream::new();
    let mut bytes = Vec::new();
    stream.append(&voice(1.0));
    run(&mut stream, |job| {
        bytes.push(job.pcm.len() * 2);
        "então, eu queria".into()
    });
    stream.append(&silence(1.2));
    stream.append(&voice(1.0));
    let text = finish(&mut stream, |job| {
        bytes.push(job.pcm.len() * 2);
        "então, eu queria".into()
    });
    assert_eq!(text, "então, eu queria");
    assert_eq!(bytes.last().copied(), Some((3.2 * 32000.0) as usize));
}

#[test]
fn the_quiet_start_of_a_word_reaches_the_recognizer() {
    let mut stream = Stream::new();
    stream.append(&speech(1.0, 2));
    stream.append(&speech(0.2, 30));
    stream.append(&speech(0.5, 400));
    let mut heard = Vec::new();
    assert_eq!(
        finish(&mut stream, |job| {
            heard = job.pcm.clone();
            "so".into()
        }),
        "so"
    );
    assert_eq!(heard.len(), (0.3 * 16000.0 + 0.5 * 16000.0) as usize);
    assert_eq!(heard[1600], 30, "the -61 dB onset arrived ahead of the -38 dB voice");
}

#[test]
fn a_lone_click_never_reaches_the_recognizer() {
    let mut stream = Stream::new();
    stream.append(&silence(1.0));
    stream.append(&speech(0.1, 8000));
    stream.append(&silence(3.0));
    let mut calls = 0;
    assert_eq!(
        finish(&mut stream, |_| {
            calls += 1;
            "Thank you.".into()
        }),
        ""
    );
    assert_eq!(calls, 0);
}

#[test]
fn continuous_speech_is_cut_at_thirty_seconds_and_the_overlap_shows_once() {
    let mut stream = Stream::new();
    let mut words = vec!["primeira frase último trecho".to_string(), "último trecho segunda frase".to_string()].into_iter();
    let mut bytes = Vec::new();
    stream.append(&voice(31.0));
    let text = finish(&mut stream, |job| {
        bytes.push(job.pcm.len() * 2);
        words.next().unwrap_or_default()
    });
    assert_eq!(text, "primeira frase último trecho segunda frase");
    assert_eq!(bytes, [30 * 32000, 48000]);
}

#[test]
fn cancel_drops_late_results() {
    let mut stream = Stream::new();
    stream.append(&voice(1.0));
    let job = stream.next_job().expect("a job");
    stream.cancel();
    assert!(!stream.complete(&job, "late text"));
    assert_eq!(stream.transcript(), "");
    assert!(stream.finished());
}

#[test]
fn silence_never_asks_the_recognizer() {
    let mut stream = Stream::new();
    stream.append(&silence(2.0));
    stream.stop();
    assert!(stream.next_job().is_none());
    assert!(stream.finished());
}

#[test]
fn nothing_settles_until_a_pause_seals_a_phrase() {
    let mut stream = Stream::new();
    stream.append(&voice(1.0));
    let partials = run(&mut stream, |_| "um dois".into());
    assert_eq!(partials.last(), Some(&("um dois".to_string(), 0)));
    stream.append(&silence(2.5));
    stream.append(&voice(1.0));
    let partials = run(&mut stream, |_| "um dois três".into());
    let (text, settled) = partials.last().cloned().expect("a partial");
    assert_eq!(text, "um dois um dois três");
    assert_eq!(settled, "um dois ".len());
}

#[test]
fn a_sealed_phrase_settles_when_its_text_comes_back() {
    let mut stream = Stream::new();
    stream.append(&voice(0.4));
    stream.append(&silence(2.5));
    let partials = run(&mut stream, |_| "palavra".into());
    assert_eq!(partials, [("palavra".to_string(), "palavra".len())]);
}

#[test]
fn resampling_does_not_depend_on_buffer_boundaries() {
    let pcm: Vec<f32> = (0..44100 * 2).map(|i| ((i / 2) as f32 / 20.0).sin() * 0.5).collect();
    let expected = Resampler::default().push(&pcm, 44100, 2);
    let mut resampler = Resampler::default();
    let chunks: Vec<i16> = pcm.chunks(254).flat_map(|chunk| resampler.push(chunk, 44100, 2)).collect();
    assert_eq!(expected.len(), 16000);
    assert_eq!(chunks, expected);
    assert_eq!(Resampler::default().push(&[0.5, -0.5], 8000, 1), [16384, 16384, -16383, -16383]);
}
