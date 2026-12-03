//! The clipboard calls Milagre makes beyond a text field's own copy and paste: a message copied as Markdown with its
//! HTML beside it, an image file copied as an image (`image:copy`), and the files a paste carries as `file://` URLs
//! (CleanShot copies a file that way, with its path as the text).
//!
//! Every copy goes through Rune's clipboard worker ([`rune::Tx::copy_rich`]), so a headless run or a test with a
//! memory clipboard never touches the person's.

use std::path::{Path, PathBuf};

use rune::{ClipboardContent, ClipboardImage, Tx};

/// Copies `text` with `html` beside it, so a rich editor pastes the formatting and a plain one the text.
pub fn copy_rich_text(tx: &mut Tx, text: &str, html: Option<&str>) {
    let content = ClipboardContent::new(text);
    tx.copy_rich(match html {
        Some(html) => content.with_html(html),
        None => content,
    });
}

/// Why an image file couldn't be copied.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ImageCopyError {
    Unreadable,
    NotPng,
}

impl std::fmt::Display for ImageCopyError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::Unreadable => "That image is no longer there.",
            Self::NotPng => "Only PNG images can be copied.",
        })
    }
}

/// The clipboard content for an image file: the PNG as an image, plus the file itself, so Finder pastes the file and
/// an editor the picture.
pub fn image_content(file: &Path) -> Result<ClipboardContent, ImageCopyError> {
    let bytes = std::fs::read(file).map_err(|_| ImageCopyError::Unreadable)?;
    let image = ClipboardImage::from_png(bytes).ok_or(ImageCopyError::NotPng)?;
    Ok(ClipboardContent::new(String::new()).with_image(image).with_files([file.to_path_buf()]))
}

/// `image:copy`.
pub fn copy_image_file(tx: &mut Tx, file: &Path) -> Result<(), ImageCopyError> {
    tx.copy_rich(image_content(file)?);
    Ok(())
}

/// The local file a `file://` URL names, percent-decoded; `None` for anything else.
pub fn file_url_path(url: &str) -> Option<PathBuf> {
    let rest = url.strip_prefix("file://")?;
    let path = rest.strip_prefix("localhost").unwrap_or(rest);
    if !path.starts_with('/') {
        return None;
    }
    let bytes = path.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let escaped = (bytes[i] == b'%').then(|| path.get(i + 1..i + 3).and_then(|hex| u8::from_str_radix(hex, 16).ok())).flatten();
        match escaped {
            Some(byte) => {
                out.push(byte);
                i += 3;
            }
            None => {
                out.push(bytes[i]);
                i += 1;
            }
        }
    }
    String::from_utf8(out).ok().map(PathBuf::from)
}

/// The files a paste brings: the clipboard's own file list, else the `file://` URLs its text holds one per line.
pub fn pasted_files(content: &ClipboardContent) -> Vec<PathBuf> {
    if !content.files().is_empty() {
        return content.files().to_vec();
    }
    content.text().lines().filter_map(|line| file_url_path(line.trim())).collect()
}
