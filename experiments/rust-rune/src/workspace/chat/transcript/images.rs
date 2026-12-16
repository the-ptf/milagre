//! Images in the transcript: thumbnails of what the user sent and the agent viewed, the large card of one the agent
//! made, and the lightbox that zooms one (rune-kit's `ImageZoom`). The fixture has no image files, so each name
//! draws a gradient of its own.

use std::cell::RefCell;
use std::collections::BTreeMap;

use rune::{Cx, El, Pixels, col, el, text};
use rune_kit::image_zoom::Preview;

use crate::app::State;
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::TEXT_12;

/// The natural size of a fixture image.
const NATURAL: [u32; 2] = [640, 400];
const GENERATED_WIDTH: f32 = 360.0;

thread_local! {
    static PIXELS: RefCell<BTreeMap<String, Pixels>> = const { RefCell::new(BTreeMap::new()) };
}

fn hash(name: &str) -> u32 {
    name.bytes().fold(2_166_136_261_u32, |h, b| (h ^ u32::from(b)).wrapping_mul(16_777_619))
}

/// A name's image: a diagonal gradient between two colours its name picks, with a lighter band.
pub fn pixels(name: &str) -> Pixels {
    PIXELS.with(|cache| {
        cache
            .borrow_mut()
            .entry(name.to_owned())
            .or_insert_with(|| {
                let h = hash(name);
                let a = [(h & 0xff) as f32, ((h >> 8) & 0xff) as f32, ((h >> 16) & 0xff) as f32];
                let b = [255.0 - a[1] * 0.6, 120.0 + a[2] * 0.4, 255.0 - a[0] * 0.5];
                let [w, hgt] = NATURAL;
                let mut rgba = Vec::with_capacity((w * hgt * 4) as usize);
                for y in 0..hgt {
                    for x in 0..w {
                        let f = (x as f32 / w as f32 + y as f32 / hgt as f32) / 2.0;
                        let band = if (y as f32 / hgt as f32 - 0.62).abs() < 0.08 { 40.0 } else { 0.0 };
                        for c in 0..3 {
                            rgba.push((a[c] * (1.0 - f) + b[c] * f + band).min(255.0) as u8);
                        }
                        rgba.push(255);
                    }
                }
                Pixels::from_rgba(w, hgt, rgba)
            })
            .clone()
    })
}

/// Drops the images the open Chat doesn't show, its running turn and lightbox included; another Chat's are drawn
/// again when it opens.
pub fn sweep(s: &State) {
    use super::build::{Card, attachments};
    use crate::workspace::model::TranscriptItem;
    let live = super::live::live_turn(s).map(|turn| turn.items).unwrap_or_default();
    let cards = s.model.chat.items.iter().chain(&live).filter_map(|item| match item {
        TranscriptItem::Card(card) => Some(card.as_ref().clone()),
        _ => None,
    });
    let mut shown: std::collections::BTreeSet<String> = s.chat_column.preview.iter().cloned().collect();
    for card in cards.chain(s.model.chat.thread.messages.iter().map(attachments)) {
        match card {
            Card::Attachments { images, .. } | Card::Viewed(images) => shown.extend(images),
            Card::Generated(name) => {
                shown.insert(name);
            }
            _ => {}
        }
    }
    PIXELS.with(|cache| cache.borrow_mut().retain(|name, _| shown.contains(name)));
}

/// The names of the images drawn and still kept.
pub fn kept() -> Vec<String> {
    PIXELS.with(|cache| cache.borrow().keys().cloned().collect())
}

fn open(name: String) -> impl Fn(&mut State) + 'static {
    move |s: &mut State| {
        s.chat_column.zoom.reset();
        s.chat_column.preview = Some(name.clone());
    }
}

/// A square thumbnail `side` points wide that opens the lightbox.
pub fn thumbnail(look: Look, key: &str, name: &str, side: f32) -> El {
    let t = look.t;
    el().key(key.to_owned())
        .size(side, side)
        .radius(RADIUS_CONTROL)
        .border(1.0, t.line)
        .clip_rounded(RADIUS_CONTROL)
        .pixels_fit(&pixels(name), rune::SurfaceFit::Fill)
        .role("button")
        .label(format!("Show {name}"))
        .help(name.to_owned())
        .on_press(open(name.to_owned()))
}

/// The large card of an image the agent made.
pub fn generated(look: Look, key: &str, name: &str) -> El {
    let t = look.t;
    let height = GENERATED_WIDTH * NATURAL[1] as f32 / NATURAL[0] as f32;
    col()
        .key(key.to_owned())
        .gap(6.0)
        .child(
            el().key(format!("{key}/image"))
                .size(GENERATED_WIDTH, height)
                .radius(RADIUS_CARD)
                .border(1.0, t.line)
                .clip_rounded(RADIUS_CARD)
                .pixels(&pixels(name))
                .role("button")
                .label(format!("Show {name}"))
                .on_press(open(name.to_owned())),
        )
        .child(text(name.to_owned()).font(look.ui(TEXT_12)).color(t.ink4))
}

/// The lightbox over the window, while an image shows large.
pub fn lightbox(s: &State, look: Look, cx: &Cx<State>) -> Option<El> {
    let name = s.chat_column.preview.as_ref()?;
    let (w, h) = cx.window_size();
    let image = el().w_full().h_full().pixels(&pixels(name)).label(name.clone());
    let preview = Preview::new(|s: &mut State| &mut s.chat_column.zoom, [NATURAL[0] as f32, NATURAL[1] as f32], image)
        .on_close(|s: &mut State, _| s.chat_column.preview = None)
        .build(&s.chat_column.zoom, &crate::theme::kit(look), [w, h], look.ap.motion == crate::theme::MotionSpeed::Off);
    Some(el().key("chat/lightbox").absolute(0.0, 0.0).w_full().h_full().child(preview))
}
