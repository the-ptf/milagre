//! H.264 from the simulator's frame relay, decoded with VideoToolbox into IOSurface-backed CoreVideo buffers that a
//! [`rune::NativeSurface`] draws without a copy. The relay sends serve-sim envelopes (`avccEnvelopes` in
//! `shared/simulator-avc.mjs`): a 4-byte big-endian length, a tag (1 the avcC configuration, 2 a keyframe, 3 a delta)
//! and the payload, whose NAL units carry the configuration's length prefix.

/// One serve-sim envelope.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Envelope<'a> {
    pub tag: u8,
    pub payload: &'a [u8],
}

pub const INVALID: &str = "Invalid simulator video data.";

/// `avccEnvelopes`: the envelopes in a relayed batch; a malformed batch is an error.
pub fn envelopes(bytes: &[u8]) -> Result<Vec<Envelope<'_>>, String> {
    let mut out = Vec::new();
    let mut offset = 0;
    while offset < bytes.len() {
        let head = bytes.get(offset..offset + 5).ok_or(INVALID)?;
        let length = u32::from_be_bytes([head[0], head[1], head[2], head[3]]) as usize;
        let end = offset.checked_add(4 + length).filter(|end| length >= 1 && *end <= bytes.len()).ok_or(INVALID)?;
        out.push(Envelope { tag: head[4], payload: &bytes[offset + 5..end] });
        offset = end;
    }
    Ok(out)
}

/// An avcC record's parameter sets and NAL length size.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AvcConfig {
    pub length_size: u8,
    pub sps: Vec<Vec<u8>>,
    pub pps: Vec<Vec<u8>>,
}

fn sets(bytes: &[u8], position: &mut usize, count: usize) -> Option<Vec<Vec<u8>>> {
    let mut out = Vec::with_capacity(count);
    for _ in 0..count {
        let size = bytes.get(*position..*position + 2)?;
        let length = usize::from(size[0]) << 8 | usize::from(size[1]);
        let start = *position + 2;
        let set = bytes.get(start..start + length).filter(|set| !set.is_empty())?;
        out.push(set.to_vec());
        *position = start + length;
    }
    Some(out)
}

impl AvcConfig {
    pub fn parse(bytes: &[u8]) -> Option<AvcConfig> {
        if bytes.len() < 7 || bytes[0] != 1 {
            return None;
        }
        let mut position = 6;
        let sps = sets(bytes, &mut position, usize::from(bytes[5] & 0x1f))?;
        let count = usize::from(*bytes.get(position)?);
        position += 1;
        let pps = sets(bytes, &mut position, count)?;
        (!sps.is_empty() && !pps.is_empty()).then_some(AvcConfig { length_size: (bytes[4] & 3) + 1, sps, pps })
    }
}

/// A frame decoded for a [`rune::NativeSurface`].
#[cfg(target_os = "macos")]
pub type Picture = rune::native_surface::macos::PixelBuffer;

/// What a batch decoded: the last picture it produced, if any.
#[cfg(not(target_os = "macos"))]
pub struct Picture;

/// Decodes a stream of envelopes: waits for a configuration, then for a keyframe, then decodes each frame.
#[derive(Default)]
pub struct Decoder {
    session: Option<imp::Session>,
    need_keyframe: bool,
}

impl Decoder {
    /// Decodes a batch; the newest picture it produced, or `None` while it waits for a configuration or keyframe.
    pub fn decode(&mut self, batch: &[u8]) -> Result<Option<Picture>, String> {
        let mut shown = None;
        for envelope in envelopes(batch)? {
            match envelope.tag {
                1 => {
                    let config = AvcConfig::parse(envelope.payload).ok_or("This viewer cannot decode the simulator's video.")?;
                    self.session = Some(imp::Session::new(&config)?);
                    self.need_keyframe = true;
                }
                2 | 3 => {
                    let Some(session) = self.session.as_mut() else { continue };
                    if envelope.tag == 3 && self.need_keyframe {
                        continue;
                    }
                    if envelope.tag == 2 {
                        self.need_keyframe = false;
                    }
                    if let Some(picture) = session.decode(envelope.payload)? {
                        shown = Some(picture);
                    }
                }
                _ => {}
            }
        }
        Ok(shown)
    }
}

#[cfg(not(target_os = "macos"))]
mod imp {
    use super::{AvcConfig, Picture};

    pub struct Session;

    impl Session {
        pub fn new(_: &AvcConfig) -> Result<Session, String> {
            Err("This viewer cannot decode simulator video.".into())
        }

        pub fn decode(&mut self, _: &[u8]) -> Result<Option<Picture>, String> {
            Ok(None)
        }
    }
}

#[cfg(target_os = "macos")]
#[allow(unsafe_code, non_upper_case_globals, non_snake_case)]
mod imp {
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};

    use super::{AvcConfig, Picture};

    type OSStatus = i32;
    type Ref = *mut c_void;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct CMTime {
        value: i64,
        timescale: i32,
        flags: u32,
        epoch: i64,
    }

    type Output = extern "C" fn(Ref, Ref, OSStatus, u32, Ref, CMTime, CMTime);

    #[repr(C)]
    struct OutputRecord {
        callback: Output,
        refcon: Ref,
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        static kCFTypeDictionaryKeyCallBacks: u8;
        static kCFTypeDictionaryValueCallBacks: u8;
        static kCFBooleanTrue: Ref;
        fn CFDictionaryCreateMutable(allocator: Ref, capacity: isize, keys: *const c_void, values: *const c_void) -> Ref;
        fn CFDictionarySetValue(dictionary: Ref, key: Ref, value: Ref);
        fn CFNumberCreate(allocator: Ref, kind: isize, value: *const c_void) -> Ref;
        fn CFRelease(object: Ref);
    }

    #[link(name = "CoreVideo", kind = "framework")]
    unsafe extern "C" {
        static kCVPixelBufferPixelFormatTypeKey: Ref;
        static kCVPixelBufferIOSurfacePropertiesKey: Ref;
        static kCVPixelBufferMetalCompatibilityKey: Ref;
    }

    #[link(name = "CoreMedia", kind = "framework")]
    unsafe extern "C" {
        fn CMVideoFormatDescriptionCreateFromH264ParameterSets(
            allocator: Ref,
            count: usize,
            pointers: *const *const u8,
            sizes: *const usize,
            length_size: i32,
            out: *mut Ref,
        ) -> OSStatus;
        fn CMBlockBufferCreateWithMemoryBlock(
            allocator: Ref,
            memory: Ref,
            length: usize,
            block_allocator: Ref,
            custom: *const c_void,
            offset: usize,
            data_length: usize,
            flags: u32,
            out: *mut Ref,
        ) -> OSStatus;
        fn CMBlockBufferReplaceDataBytes(source: *const c_void, destination: Ref, offset: usize, length: usize) -> OSStatus;
        fn CMSampleBufferCreateReady(
            allocator: Ref,
            data: Ref,
            format: Ref,
            samples: isize,
            timings: isize,
            timing: *const c_void,
            sizes: isize,
            size: *const usize,
            out: *mut Ref,
        ) -> OSStatus;
    }

    #[link(name = "VideoToolbox", kind = "framework")]
    unsafe extern "C" {
        fn VTDecompressionSessionCreate(
            allocator: Ref,
            format: Ref,
            decoder: Ref,
            destination: Ref,
            output: *const OutputRecord,
            out: *mut Ref,
        ) -> OSStatus;
        fn VTDecompressionSessionDecodeFrame(session: Ref, sample: Ref, flags: u32, frame: Ref, info: *mut u32) -> OSStatus;
        fn VTDecompressionSessionWaitForAsynchronousFrames(session: Ref) -> OSStatus;
        fn VTDecompressionSessionInvalidate(session: Ref);
    }

    const NUMBER_SINT32: isize = 3;
    const FORMAT_420V: i32 = 0x3432_3076;
    const ASSURE_MEMORY_NOW: u32 = 1;

    type Slot = Option<Result<Picture, String>>;

    extern "C" fn output(_: Ref, frame: Ref, status: OSStatus, _: u32, image: Ref, _: CMTime, _: CMTime) {
        let slot = frame.cast::<Slot>();
        if slot.is_null() {
            return;
        }
        let picture = if status != 0 || image.is_null() {
            Err(format!("The simulator video could not be decoded ({status})."))
        } else {
            unsafe { Picture::from_raw(image) }
        };
        unsafe { *slot = Some(picture) };
    }

    fn check(status: OSStatus, what: &str) -> Result<(), String> {
        if status == 0 { Ok(()) } else { Err(format!("{what} failed ({status}).")) }
    }

    struct Owned(Ref);

    impl Drop for Owned {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { CFRelease(self.0) };
            }
        }
    }

    fn attributes() -> Owned {
        unsafe {
            let dictionary = Owned(CFDictionaryCreateMutable(
                null_mut(),
                0,
                (&raw const kCFTypeDictionaryKeyCallBacks).cast(),
                (&raw const kCFTypeDictionaryValueCallBacks).cast(),
            ));
            let surface = Owned(CFDictionaryCreateMutable(
                null_mut(),
                0,
                (&raw const kCFTypeDictionaryKeyCallBacks).cast(),
                (&raw const kCFTypeDictionaryValueCallBacks).cast(),
            ));
            let kind = FORMAT_420V;
            let format = Owned(CFNumberCreate(null_mut(), NUMBER_SINT32, (&raw const kind).cast()));
            CFDictionarySetValue(dictionary.0, kCVPixelBufferPixelFormatTypeKey, format.0);
            CFDictionarySetValue(dictionary.0, kCVPixelBufferIOSurfacePropertiesKey, surface.0);
            CFDictionarySetValue(dictionary.0, kCVPixelBufferMetalCompatibilityKey, kCFBooleanTrue);
            dictionary
        }
    }

    /// One VideoToolbox session for one avcC configuration.
    pub struct Session {
        session: Ref,
        format: Owned,
    }

    unsafe impl Send for Session {}

    impl Session {
        pub fn new(config: &AvcConfig) -> Result<Session, String> {
            let sets: Vec<&Vec<u8>> = config.sps.iter().chain(&config.pps).collect();
            let pointers: Vec<*const u8> = sets.iter().map(|set| set.as_ptr()).collect();
            let sizes: Vec<usize> = sets.iter().map(|set| set.len()).collect();
            let mut format = null_mut();
            check(
                unsafe {
                    CMVideoFormatDescriptionCreateFromH264ParameterSets(
                        null_mut(),
                        sets.len(),
                        pointers.as_ptr(),
                        sizes.as_ptr(),
                        i32::from(config.length_size),
                        &mut format,
                    )
                },
                "Reading the simulator's video format",
            )?;
            let format = Owned(format);
            let attributes = attributes();
            let record = OutputRecord { callback: output, refcon: null_mut() };
            let mut session = null_mut();
            check(
                unsafe { VTDecompressionSessionCreate(null_mut(), format.0, null_mut(), attributes.0, &record, &mut session) },
                "Starting the video decoder",
            )?;
            Ok(Session { session, format })
        }

        pub fn decode(&mut self, frame: &[u8]) -> Result<Option<Picture>, String> {
            let mut block = null_mut();
            check(
                unsafe {
                    CMBlockBufferCreateWithMemoryBlock(
                        null_mut(),
                        null_mut(),
                        frame.len(),
                        null_mut(),
                        null(),
                        0,
                        frame.len(),
                        ASSURE_MEMORY_NOW,
                        &mut block,
                    )
                },
                "Reading a video frame",
            )?;
            let block = Owned(block);
            check(unsafe { CMBlockBufferReplaceDataBytes(frame.as_ptr().cast(), block.0, 0, frame.len()) }, "Reading a video frame")?;
            let mut sample = null_mut();
            let size = frame.len();
            check(
                unsafe { CMSampleBufferCreateReady(null_mut(), block.0, self.format.0, 1, 0, null(), 1, &size, &mut sample) },
                "Reading a video frame",
            )?;
            let sample = Owned(sample);
            let mut slot: Slot = None;
            let mut info = 0;
            let status = unsafe {
                let status = VTDecompressionSessionDecodeFrame(self.session, sample.0, 0, (&raw mut slot).cast(), &mut info);
                VTDecompressionSessionWaitForAsynchronousFrames(self.session);
                status
            };
            check(status, "Decoding the simulator's video")?;
            slot.transpose()
        }
    }

    impl Drop for Session {
        fn drop(&mut self) {
            unsafe {
                VTDecompressionSessionInvalidate(self.session);
                CFRelease(self.session);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CLIP: &[u8] = include_bytes!("video-fixture.avcc");

    #[test]
    fn envelopes_split_and_reject_truncated_batches() {
        let parts = envelopes(CLIP).expect("the clip's envelopes");
        assert_eq!(parts.iter().map(|e| e.tag).collect::<Vec<_>>(), vec![1, 2, 3, 3]);
        assert_eq!(envelopes(&CLIP[..CLIP.len() - 1]), Err(INVALID.to_owned()));
        assert_eq!(envelopes(&[0, 0, 0, 0, 1]), Err(INVALID.to_owned()));
        assert_eq!(envelopes(&[]), Ok(Vec::new()));
    }

    #[test]
    fn the_configuration_names_its_parameter_sets() {
        let config = AvcConfig::parse(envelopes(CLIP).unwrap()[0].payload).expect("avcC");
        assert_eq!((config.length_size, config.sps.len(), config.pps.len()), (4, 1, 1));
        assert_eq!(config.sps[0][0] & 0x1f, 7);
        assert!(AvcConfig::parse(&[1, 2, 3]).is_none());
    }

    #[test]
    fn deltas_wait_for_a_keyframe() {
        let parts = envelopes(CLIP).unwrap();
        let batch = |list: &[Envelope]| -> Vec<u8> {
            list.iter()
                .flat_map(|e| [((e.payload.len() + 1) as u32).to_be_bytes().to_vec(), vec![e.tag], e.payload.to_vec()].concat())
                .collect()
        };
        let mut decoder = Decoder::default();
        assert!(decoder.decode(&batch(&[parts[2]])).unwrap().is_none(), "nothing to decode without a configuration");
        let configured = decoder.decode(&batch(&[parts[0], parts[3]]));
        assert!(matches!(configured, Ok(None)), "a delta before the keyframe is skipped");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn videotoolbox_decodes_the_clip_onto_a_native_surface() {
        let mut decoder = Decoder::default();
        let picture = decoder.decode(CLIP).expect("the clip decodes").expect("a picture");
        let surface = rune::NativeSurface::new();
        surface.push(picture, 1).expect("the surface takes the buffer");
        assert_eq!(surface.latest().map(|frame| frame.size), Some([64, 48]));
    }
}
