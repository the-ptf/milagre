use std::{collections::HashMap, sync::Arc};

use base64::{Engine as _, engine::general_purpose::STANDARD};
use rune::{Cx, El, Image, ImageCache, Pixels, SurfaceFit, el, row};
use rune_kit::image_zoom::{ImageZoom, Preview};
use serde_json::json;

use super::{Message, composer::photos, thread::line};
use crate::app::State;
use crate::data::LOCAL;
use crate::theme::metrics::RADIUS_CONTROL;
use crate::theme::{Look, MotionSpeed};

struct Photo {
    name: String,
    bytes: Arc<[u8]>,
    thumb: Image,
}

#[derive(Default)]
pub(super) struct Photos {
    messages: HashMap<String, Vec<Photo>>,
    cache: Option<ImageCache>,
    pub(super) preview: Option<(String, Pixels)>,
    zoom: ImageZoom,
}

impl State {
    pub(super) fn angelo_prune_photos(&mut self) {
        let angelo = &mut *self.angelo;
        let messages = &angelo.snapshot.messages;
        if angelo.photos.messages.keys().any(|id| !messages.iter().any(|message| &message.id == id)) {
            let retained: std::collections::HashSet<_> = messages.iter().map(|message| message.id.as_str()).collect();
            angelo.photos.messages.retain(|id, _| retained.contains(id.as_str()));
        }
    }

    pub(super) fn angelo_load_photos(&mut self, id: String) {
        let slot = format!("angelo/photos/{id}");
        if self.angelo.photos.messages.contains_key(&id) || self.settings_loading(&slot) {
            return;
        }
        self.settings_request(slot, LOCAL, "orchestrator:message:images", json!([id]), move |s, answer| {
            if !s.angelo.snapshot.messages.iter().any(|message| message.id == id) {
                return;
            }
            let images = answer.ok().and_then(|value| value.as_array().cloned()).unwrap_or_default();
            let wake = s.source.clone();
            let cache = s.angelo.photos.cache.get_or_insert_with(|| ImageCache::new(Arc::new(move || wake.terminal_wake())));
            let images = images
                .iter()
                .filter_map(|image| {
                    let name = image["name"].as_str()?.to_owned();
                    let (_, data) = image["dataUrl"].as_str()?.split_once(";base64,")?;
                    let bytes: Arc<[u8]> = STANDARD.decode(data).ok()?.into();
                    let thumb = cache.load_scaled(bytes.clone(), 80.0, 2.0);
                    Some(Photo { name, thumb, bytes })
                })
                .collect();
            s.angelo.photos.messages.insert(id, images);
        });
    }

    pub(super) fn angelo_preview_photo(&mut self, id: &str, index: usize) {
        let group = &mut self.angelo.photos;
        let Some(photo) = group.messages.get(id).and_then(|images| images.get(index)) else { return };
        let Some(cache) = &group.cache else { return };
        let image = cache.load(photo.bytes.clone());
        if image.wait().is_ok() {
            group.zoom.reset();
            group.preview = Some((photo.name.clone(), image.pixels().clone()));
        }
    }
}

pub(super) fn message_images(s: &State, look: Look, key: &str, message: &Message) -> Option<El> {
    if message.images == 0 {
        return None;
    }
    let wrap = row().w_full().justify_end().flex_wrap().gap(6.0);
    let Some(images) = s.angelo.photos.messages.get(&message.id) else {
        let id = message.id.clone();
        return Some(wrap.key(format!("{key}/photos")).child(line(look, photos(message.images))).on_visible(
            move |s: &mut State, visible, tx| {
                if visible {
                    s.angelo_load_photos(id.clone());
                    if !s.angelo.photos.messages.contains_key(&id) {
                        tx.live_only();
                    }
                } else {
                    tx.live_only();
                }
            },
        ));
    };
    if images.is_empty() {
        return Some(wrap.child(line(look, photos(message.images))));
    }
    Some(wrap.children(images.iter().enumerate().map(|(i, photo)| {
        let id = message.id.clone();
        el().key(format!("{key}/photo/{i}"))
            .size(80.0, 80.0)
            .radius(RADIUS_CONTROL)
            .clip_rounded(RADIUS_CONTROL)
            .pixels_fit(photo.thumb.pixels(), SurfaceFit::Fill)
            .role("button")
            .label(format!("Show {}", photo.name))
            .focusable(true)
            .on_press(move |s: &mut State| s.angelo_preview_photo(&id, i))
    })))
}

pub(crate) fn overlay(s: &State, look: Look, cx: &Cx<State>) -> Option<El> {
    let (name, pixels) = s.angelo.photos.preview.as_ref()?;
    let (w, h) = cx.window_size();
    let image = el().w_full().h_full().pixels(pixels).label(name.clone());
    let preview = Preview::new(|s: &mut State| &mut s.angelo.photos.zoom, [pixels.size().0 as f32, pixels.size().1 as f32], image)
        .on_close(|s: &mut State, _| s.angelo.photos.preview = None)
        .build(&s.angelo.photos.zoom, &crate::theme::kit(look), [w, h], look.ap.motion == MotionSpeed::Off);
    Some(el().key("angelo/photo-preview").absolute(0.0, 0.0).w_full().h_full().child(preview))
}
