//! The microphone, for dictation: macOS's permission for it (`AVCaptureDevice`) and the default input's audio as
//! float frames with their rate and channel count (`cpal`), what main's renderer gets from `getUserMedia`.

use std::sync::mpsc::Sender;

/// Whether this app may record from the microphone.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Permission {
    /// Not asked yet: opening the microphone asks.
    Unknown,
    Denied,
    Granted,
}

/// A buffer of the microphone's audio, channels interleaved.
#[derive(Debug)]
pub struct Chunk {
    pub data: Vec<f32>,
    pub rate: u32,
    pub channels: usize,
}

#[cfg(target_os = "macos")]
mod mac {
    use objc2::msg_send;
    use objc2::runtime::{AnyClass, AnyObject};

    #[link(name = "AVFoundation", kind = "framework")]
    unsafe extern "C" {
        static AVMediaTypeAudio: *const AnyObject;
    }

    pub fn status() -> isize {
        let Some(class) = AnyClass::get(c"AVCaptureDevice") else { return 3 };
        unsafe { msg_send![class, authorizationStatusForMediaType: AVMediaTypeAudio] }
    }
}

/// macOS's answer for the microphone (`AVAuthorizationStatus`).
pub fn permission() -> Permission {
    #[cfg(target_os = "macos")]
    return match mac::status() {
        0 => Permission::Unknown,
        3 => Permission::Granted,
        _ => Permission::Denied,
    };
    #[cfg(not(target_os = "macos"))]
    Permission::Granted
}

/// The open microphone; dropping it closes it.
pub struct Input {
    #[cfg(target_os = "macos")]
    _stream: cpal::Stream,
}

/// Opens the default input, sending its audio to `sink` until dropped.
pub fn open(sink: Sender<Chunk>) -> Result<Input, String> {
    #[cfg(target_os = "macos")]
    {
        use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
        use cpal::{Sample, SampleFormat};

        let device = cpal::default_host().default_input_device().ok_or("There is no microphone.")?;
        let supported = device.default_input_config().map_err(|error| error.to_string())?;
        let config = supported.config();
        let (rate, channels) = (config.sample_rate, usize::from(config.channels));
        let failed = |_: cpal::Error| {};
        let stream = match supported.sample_format() {
            SampleFormat::F32 => device.build_input_stream(
                config,
                move |data: &[f32], _: &_| drop(sink.send(Chunk { data: data.to_vec(), rate, channels })),
                failed,
                None,
            ),
            SampleFormat::I16 => device.build_input_stream(
                config,
                move |data: &[i16], _: &_| {
                    let data = data.iter().map(|sample| sample.to_sample::<f32>()).collect();
                    drop(sink.send(Chunk { data, rate, channels }));
                },
                failed,
                None,
            ),
            SampleFormat::I32 => device.build_input_stream(
                config,
                move |data: &[i32], _: &_| {
                    let data = data.iter().map(|sample| sample.to_sample::<f32>()).collect();
                    drop(sink.send(Chunk { data, rate, channels }));
                },
                failed,
                None,
            ),
            other => return Err(format!("The microphone gives {other} audio, which dictation can't read.")),
        }
        .map_err(|error| error.to_string())?;
        stream.play().map_err(|error| error.to_string())?;
        Ok(Input { _stream: stream })
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = sink;
        Err("This computer's microphone isn't supported yet.".into())
    }
}
