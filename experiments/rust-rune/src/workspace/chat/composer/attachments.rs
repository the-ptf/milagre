//! Attachments (`ComposerAttachments.tsx`, `composer-attachments.ts`): files picked with the paperclip, dropped on
//! the card or pasted, and pasted pictures. An image is named in the prompt as `[Image #N]`, N its place among the
//! images; removing one drops its chip and renumbers the later ones (`shiftImageMentions`). Each sits in a row
//! above the prompt as a tile: the image's tile with its size, or the file's name and folder, with a remove button.

use std::path::Path;
use std::sync::Arc;

use rune::{El, col, el, row, text};

use crate::app::State;
use crate::icons::{self, IconSize};
use crate::platform::dialogs::IMAGE_TYPES;
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CHIP, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, TEXT_11, TEXT_12, weight};
use crate::ui::button::{IconButton, IconSide};

/// `MAX_IMAGE_BYTES`: the largest image the composer takes.
pub const MAX_IMAGE_BYTES: usize = 50 * 1024 * 1024;
pub const ERROR_SIZE: &str = "Each image must be 50 MiB or smaller.";
pub const ERROR_PASTE: &str = "Could not read the pasted image. Try again.";
/// A tile's height and an image tile's width.
const TILE: f32 = 48.0;
const FILE_TILE_MAX: f32 = 220.0;

/// One attachment.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Attachment {
    pub name: Arc<str>,
    /// The file on this computer; `None` for a pasted picture.
    pub path: Option<Arc<str>>,
    pub bytes: usize,
    /// An image's pixel size; `None` for any other file.
    pub image: Option<(u32, u32)>,
}

impl Attachment {
    pub fn is_image(&self) -> bool {
        self.image.is_some()
    }

    /// A file from disk: an image when its extension says so.
    pub fn file(path: &Path) -> Attachment {
        let name = path.file_name().map_or_else(|| path.to_string_lossy().into_owned(), |name| name.to_string_lossy().into_owned());
        let image = path
            .extension()
            .map(|ext| ext.to_string_lossy().to_ascii_lowercase())
            .filter(|ext| IMAGE_TYPES.contains(&ext.as_str()))
            .map(|_| (0, 0));
        let bytes = std::fs::metadata(path).map_or(0, |meta| meta.len() as usize);
        Attachment { name: name.into(), path: Some(path.to_string_lossy().as_ref().into()), bytes, image }
    }

    /// A picture from the clipboard, named the way the desktop names one.
    pub fn pasted(index: u64, size: (u32, u32), bytes: usize) -> Attachment {
        Attachment { name: format!("Pasted image {index}.png").into(), path: None, bytes, image: Some(size) }
    }

    /// The folder a file sits in, as the tile's second line.
    fn folder(&self) -> String {
        self.path
            .as_deref()
            .and_then(|path| Path::new(path).parent())
            .map(|parent| parent.to_string_lossy().into_owned())
            .unwrap_or_else(|| "Pasted".into())
    }
}

fn remove_button(look: Look, i: usize, name: &str) -> El {
    IconButton::new(format!("composer/attachment/{i}/remove"), &icons::CANCEL_01, format!("Remove {name}"))
        .size(IconSide::S20)
        .on_press(move |s: &mut State, _| s.composer_remove_attachment(i))
        .build(look)
}

fn tile(look: Look, i: usize, attachment: &Attachment, image_index: Option<u64>) -> El {
    let t = look.t;
    let (glyph, title, detail) = match (attachment.image, image_index) {
        (Some((w, h)), Some(index)) => {
            let size = if w > 0 && h > 0 { format!("{w}\u{d7}{h}") } else { attachment.name.to_string() };
            (&icons::IMAGE_01, format!("Image #{index}"), size)
        }
        _ => (&icons::FILE_01, attachment.name.to_string(), attachment.folder()),
    };
    row()
        .key(format!("composer/attachment/{i}"))
        .role("group")
        .label(format!("Attachment {title}"))
        .h(TILE)
        .max_w(FILE_TILE_MAX)
        .pl(8.0)
        .pr(4.0)
        .gap(8.0)
        .items_center()
        .radius(RADIUS_CONTROL)
        .border(1.0, t.line)
        .fill(t.field)
        .child(el().size(32.0, 32.0).radius(RADIUS_CHIP).fill(t.inset).center().child(icons::glyph(glyph, IconSize::S16, t.ink3)))
        .child(
            col()
                .shrink()
                .min_w(0.0)
                .child(text(title).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink).truncate())
                .child(text(detail).font(look.ui(TEXT_11)).color(t.ink3).truncate()),
        )
        .child(remove_button(look, i, &attachment.name))
}

/// The row above the prompt, with the last error under it; `None` when there is nothing to show.
pub fn view(attachments: &[Attachment], error: Option<&str>, look: Look) -> Option<El> {
    if attachments.is_empty() && error.is_none() {
        return None;
    }
    let t = look.t;
    let mut images = 0;
    let tiles = attachments.iter().enumerate().map(|(i, attachment)| {
        let index = attachment.is_image().then(|| {
            images += 1;
            images
        });
        tile(look, i, attachment, index)
    });
    let tiles: Vec<El> = tiles.collect();
    Some(
        col()
            .key("composer/attachments")
            .w_full()
            .gap(6.0)
            .px(4.0)
            .children((!tiles.is_empty()).then(|| row().w_full().gap(8.0).flex_wrap().children(tiles)))
            .children(error.map(|error| text(error.to_owned()).key("composer/attachments/error").font(look.ui(TEXT_12)).color(t.red_ink))),
    )
}
