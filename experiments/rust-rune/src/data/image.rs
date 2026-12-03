//! An image as data: the encoded bytes a host answers with (`project:image`), decoded and cached by the UI.

use std::sync::Arc;

/// The encoding of [`ImageData::bytes`].
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ImageFormat {
    Png,
    Jpeg,
    Webp,
    Gif,
    Svg,
    Bmp,
    Tiff,
    Ico,
}

/// An encoded image. Clones share the bytes.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct ImageData {
    pub format: ImageFormat,
    pub bytes: Arc<[u8]>,
}

impl ImageData {
    pub fn new(format: ImageFormat, bytes: impl Into<Arc<[u8]>>) -> ImageData {
        ImageData { format, bytes: bytes.into() }
    }
}
