//! Attachments (`Attachments.tsx`, `composer-attachments.ts`): files picked with the paperclip, dropped on the card
//! or pasted, and pasted pictures. An image is named in the prompt as `[Image #N]`, N its place among the images;
//! removing one drops its chip and renumbers the later ones (`shiftImageMentions`). Each sits in a wrapping row above
//! the prompt as an `inset` tile: an image's 80-point thumbnail with its `#N` badge and name, or a file's sheet with
//! its extension and name under it, and the round remove button on the corner.

use std::cell::OnceCell;
use std::path::Path;
use std::sync::Arc;

use rune::{El, ImageCache, ImageId, Pixels, SurfaceFit, col, el, text};

use crate::app::State;
use crate::data::OutgoingImage;
use crate::icons::{self, IconSize};
use crate::platform::dialogs::IMAGE_TYPES;
use crate::theme::Look;
use crate::theme::elevation::{shadow_card, with_shadows};
use crate::theme::metrics::{RADIUS_CONTROL, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_10, TEXT_11, weight};

/// `MAX_IMAGE_BYTES`: the largest image the composer takes.
pub const MAX_IMAGE_BYTES: usize = 50 * 1024 * 1024;
pub const ERROR_SIZE: &str = "Each image must be 50 MiB or smaller.";
pub const ERROR_PASTE: &str = "Could not read the pasted image. Try again.";
/// `IMAGE_ERRORS.type`: a file that isn't a picture where only pictures go.
pub const ERROR_TYPE: &str = "Use PNG, JPEG, WebP, or GIF images.";

/// What removing tile `i` does.
pub type Remove = fn(&mut State, usize);
/// `size-20`, the image name's `max-w-28`, the extension's `max-w-16`, the remove button's `size-5`.
const THUMB: f32 = 80.0;
const IMAGE_NAME_MAX: f32 = 112.0;
const EXTENSION_MAX: f32 = 64.0;
const REMOVE: f32 = 20.0;
/// Thumbnails decode at twice their size, for Retina screens.
const THUMB_SCALE: f32 = 2.0;

/// A decoded thumbnail; two are equal when they hold the same image.
#[derive(Clone)]
pub struct Thumb {
    id: ImageId,
    pixels: Pixels,
}

impl PartialEq for Thumb {
    fn eq(&self, other: &Thumb) -> bool {
        self.id == other.id
    }
}

impl Eq for Thumb {}

impl std::fmt::Debug for Thumb {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Thumb").finish_non_exhaustive()
    }
}

thread_local! {
    static THUMBS: OnceCell<ImageCache> = const { OnceCell::new() };
}

/// Decodes `image` to a thumbnail now, so the tile draws it on the next frame; `None` when it does not decode.
fn decode(image: impl FnOnce(&ImageCache) -> rune::Image) -> Option<Thumb> {
    THUMBS.with(|cell| {
        let cache = cell.get_or_init(|| ImageCache::new(Arc::new(|| {})));
        let image = image(cache);
        image.wait().ok()?;
        Some(Thumb { id: image.id(), pixels: image.pixels().clone() })
    })
}

/// One attachment.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Attachment {
    pub name: Arc<str>,
    /// The file on this computer; `None` for a pasted picture.
    pub path: Option<Arc<str>>,
    pub bytes: usize,
    /// An image's pixel size; `None` for any other file.
    pub image: Option<(u32, u32)>,
    pub thumb: Option<Thumb>,
    /// A pasted picture's PNG, sent as an upload since it has no file.
    pub data: Option<Arc<[u8]>>,
}

impl Attachment {
    pub fn is_image(&self) -> bool {
        self.image.is_some()
    }

    /// A file from disk: an image when its extension says so, with its thumbnail.
    pub fn file(path: &Path) -> Attachment {
        let name = path.file_name().map_or_else(|| path.to_string_lossy().into_owned(), |name| name.to_string_lossy().into_owned());
        let image = path
            .extension()
            .map(|ext| ext.to_string_lossy().to_ascii_lowercase())
            .filter(|ext| IMAGE_TYPES.contains(&ext.as_str()))
            .map(|_| (0, 0));
        let bytes = std::fs::metadata(path).map_or(0, |meta| meta.len() as usize);
        let thumb = image.and_then(|_| decode(|cache| cache.file(path, THUMB, THUMB_SCALE)));
        Attachment { name: name.into(), path: Some(path.to_string_lossy().as_ref().into()), bytes, image, thumb, data: None }
    }

    /// A picture from the clipboard, named the way the desktop names one.
    pub fn pasted(index: u64, size: (u32, u32), png: &[u8]) -> Attachment {
        let bytes: Arc<[u8]> = png.into();
        let thumb = (!png.is_empty()).then(|| decode(|cache| cache.load_scaled(bytes.clone(), THUMB, THUMB_SCALE))).flatten();
        let data = Some(bytes).filter(|bytes| !bytes.is_empty());
        Attachment { name: format!("Pasted image {index}.png").into(), path: None, bytes: png.len(), image: Some(size), thumb, data }
    }

    fn extension(&self) -> Option<&str> {
        let (stem, ext) = self.name.rsplit_once('.')?;
        (!stem.is_empty() && !ext.is_empty() && !ext.contains('/')).then_some(ext)
    }
}

/// The images as a message sends them, numbered in order.
pub fn outgoing_images(attachments: &[Attachment]) -> Vec<OutgoingImage> {
    attachments
        .iter()
        .filter(|attachment| attachment.is_image())
        .enumerate()
        .map(|(i, attachment)| OutgoingImage {
            index: i as u64 + 1,
            name: attachment.name.clone(),
            path: attachment.path.clone(),
            bytes: attachment.bytes,
            data: attachment.data.clone(),
        })
        .collect()
}

fn remove_button(look: Look, prefix: &str, i: usize, name: &str, remove: Remove) -> El {
    let t = look.t;
    el().key(format!("{prefix}/attachment/{i}/remove"))
        .role("button")
        .label(format!("Remove {name}"))
        .pin(None, Some(-4.0), Some(-4.0), None)
        .size(REMOVE, REMOVE)
        .radius(REMOVE / 2.0)
        .border(1.0, t.line)
        .fill(t.surface)
        .hover(t.hover)
        .center()
        .no_window_drag()
        .on_press(move |s: &mut State| remove(s, i))
        .child(icons::glyph(&icons::CANCEL_01, IconSize::S12, t.ink))
}

fn name_line(look: Look, name: &str, max: f32, centered: bool) -> El {
    let t = look.t;
    let line = text(name.to_owned()).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink2).truncate().max_w(max).px(4.0);
    if centered { line.align(rune::Align::Center) } else { line }
}

fn image_tile(look: Look, attachment: &Attachment) -> El {
    let t = look.t;
    let thumb = match &attachment.thumb {
        Some(thumb) => el().size(THUMB, THUMB).radius(RADIUS_INLINE).clip_rounded(RADIUS_INLINE).pixels_fit(&thumb.pixels, SurfaceFit::Fit),
        None => el().size(THUMB, THUMB).radius(RADIUS_INLINE).fill(t.hover2),
    };
    col().role("button").label(format!("Preview {}", attachment.name)).radius(RADIUS_INLINE).child(thumb).child(name_line(
        look,
        &attachment.name,
        IMAGE_NAME_MAX,
        false,
    ))
}

fn file_tile(look: Look, attachment: &Attachment) -> El {
    let t = look.t;
    let sheet = col()
        .size(THUMB, THUMB)
        .gap(4.0)
        .center()
        .radius(RADIUS_INLINE)
        .fill(t.surface)
        .child(icons::glyph(&icons::FILE_01, IconSize::S18, t.ink2))
        .children(
            attachment
                .extension()
                .map(|ext| text(ext.to_owned()).font(look.ui(weight(TEXT_11, MEDIUM))).color(t.ink2).truncate().max_w(EXTENSION_MAX)),
        );
    col()
        .role("button")
        .label(format!("Preview {}", attachment.name))
        .help(attachment.path.as_deref().unwrap_or(&attachment.name).to_owned())
        .radius(RADIUS_INLINE)
        .hover(t.hover)
        .child(sheet)
        .child(name_line(look, &attachment.name, THUMB, true))
}

fn badge(look: Look, index: u64) -> El {
    let t = look.t;
    let label = text(format!("#{index}")).font(look.ui(weight(TEXT_10, SEMIBOLD))).color(t.ink);
    with_shadows(
        el().pin(Some(6.0), Some(6.0), None, None).px(4.0).py(1.0).radius(RADIUS_INLINE).fill(t.surface).child(label),
        shadow_card(t),
    )
}

fn tile(look: Look, prefix: &str, i: usize, attachment: &Attachment, image_index: Option<u64>, remove: Remove) -> El {
    let t = look.t;
    let body = if attachment.is_image() { image_tile(look, attachment) } else { file_tile(look, attachment) };
    el().key(format!("{prefix}/attachment/{i}"))
        .role("group")
        .label(format!("Attachment {}", attachment.name))
        .padding(4.0)
        .radius(RADIUS_CONTROL)
        .border(1.0, t.line)
        .fill(t.inset)
        .child(body)
        .children(image_index.map(|index| badge(look, index)))
        .child(remove_button(look, prefix, i, &attachment.name, remove))
}

/// The row above the prompt; `None` when nothing is attached.
pub fn view(attachments: &[Attachment], look: Look) -> Option<El> {
    strip(attachments, look, "composer", |s, i| s.composer_remove_attachment(i))
}

/// The tiles under `prefix` (`{prefix}/attachments`, `{prefix}/attachment/{i}`), each removed with `remove`; `None`
/// when nothing is attached.
pub fn strip(attachments: &[Attachment], look: Look, prefix: &str, remove: Remove) -> Option<El> {
    if attachments.is_empty() {
        return None;
    }
    let mut images = 0;
    let tiles: Vec<El> = attachments
        .iter()
        .enumerate()
        .map(|(i, attachment)| {
            let index = attachment.is_image().then(|| {
                images += 1;
                images
            });
            tile(look, prefix, i, attachment, index, remove)
        })
        .collect();
    Some(
        rune::row()
            .key(format!("{prefix}/attachments"))
            .role("group")
            .label("Attachments")
            .w_full()
            .gap(8.0)
            .items_start()
            .flex_wrap()
            .children(tiles),
    )
}
