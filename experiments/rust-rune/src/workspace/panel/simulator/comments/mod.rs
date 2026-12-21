//! Comments on the simulator (`agents/SimulatorComments.tsx`): while the toggle is armed a click on the screen pins a
//! comment with a standard square of the screen captured around it, and a drag captures the box drawn. Written
//! comments with their captures go to the agent together.
//!
//! - `shot.rs`: the capture. `view.rs`: the header's controls, the layer over the screen, the pins and the bubble.

pub mod scenes;
mod shot;
pub mod view;

#[cfg(test)]
mod tests;

use rune::{Pixels, TextEdit};
use serde_json::Value;

use super::calls::WAIT;
use super::geometry::{Geometry, STAGE_INSET, geometry};
use super::types::{Format, FrameRequest};
use super::viewer::LANE;
use crate::app::State;
use crate::data::OutgoingImage;
use crate::logic::page_comments::SEND_AT_ONCE;
use crate::logic::simulator_comments::{self as model, Area, Point};

/// A comment on the screen, waiting to be sent with its capture.
#[derive(Debug)]
pub struct Draft {
    pub key: String,
    pub chat: String,
    pub device_id: String,
    pub device: model::Device,
    pub point: Point,
    pub area: Area,
    pub drawn: bool,
    pub text: String,
    pub png: Option<Vec<u8>>,
    pub thumb: Option<Pixels>,
    pub pending: bool,
    pub error: Option<String>,
    pub screen: (f32, f32),
}

#[derive(Debug, Default)]
pub struct Comments {
    pub drafts: Vec<Draft>,
    pub open: Option<String>,
    pub commenting: bool,
    pub sending: bool,
    pub failed: bool,
    pub marking: Option<[f32; 4]>,
    pub edit: TextEdit,
}

impl Comments {
    /// What a draft says, with what is being typed into its bubble.
    pub fn text_of<'a>(&'a self, draft: &'a Draft) -> &'a str {
        if self.open.as_deref() == Some(draft.key.as_str()) { &self.edit.text } else { &draft.text }
    }

    pub fn mine<'a>(&'a self, chat: &'a str) -> impl Iterator<Item = &'a Draft> {
        self.drafts.iter().filter(move |draft| draft.chat == chat)
    }

    /// The drafts a Send would hand over: written, with their capture.
    pub fn ready<'a>(&'a self, chat: &str) -> Vec<&'a Draft> {
        self.drafts.iter().filter(|draft| draft.chat == chat && !self.text_of(draft).trim().is_empty() && draft.png.is_some()).collect()
    }

    /// While the layer or a bubble is over the screen, touches don't reach the simulator.
    pub fn covers(&self) -> bool {
        self.commenting || self.open.is_some()
    }

    /// Leaving a Chat: its drafts stay, the layer, the bubble and the box being drawn don't.
    pub fn reset_view(&mut self) {
        self.flush();
        self.open = None;
        self.commenting = false;
        self.marking = None;
        self.edit = TextEdit::default();
    }

    fn flush(&mut self) {
        let text = std::mem::take(&mut self.edit.text);
        if let Some(draft) = self.open.as_ref().and_then(|key| self.drafts.iter_mut().find(|draft| &draft.key == key)) {
            draft.text = text;
        }
    }
}

fn new_key() -> String {
    crate::platform::webview::cdp::random_hex(4)
}

fn screen(s: &State) -> Option<Geometry> {
    let v = s.simulator.viewer.as_ref()?;
    let [width, height] = s.simulator.stage;
    geometry(v.capture(), width, height, STAGE_INSET)
}

impl State {
    pub fn sim_comments_toggle(&mut self) {
        self.sim_comments_close();
        let comments = &mut self.simulator.comments;
        comments.commenting = !comments.commenting;
        comments.marking = None;
    }

    /// Esc: the open bubble, else the armed layer. `true` when it did either.
    pub fn sim_comments_escape(&mut self) -> bool {
        let comments = &mut self.simulator.comments;
        if comments.open.is_some() {
            self.sim_comments_close();
            return true;
        }
        if comments.commenting {
            comments.commenting = false;
            comments.marking = None;
            return true;
        }
        false
    }

    pub fn sim_comments_close(&mut self) {
        let comments = &mut self.simulator.comments;
        comments.flush();
        comments.open = None;
        comments.edit = TextEdit::default();
    }

    pub fn sim_comments_open(&mut self, key: &str) {
        self.sim_comments_close();
        let comments = &mut self.simulator.comments;
        let Some(draft) = comments.drafts.iter().find(|draft| draft.key == key) else { return };
        comments.edit = TextEdit::new(&draft.text);
        comments.open = Some(key.to_owned());
    }

    pub fn sim_comments_remove(&mut self, key: &str) {
        let comments = &mut self.simulator.comments;
        if comments.open.as_deref() == Some(key) {
            comments.open = None;
            comments.edit = TextEdit::default();
        }
        comments.drafts.retain(|draft| draft.key != key);
    }

    /// A click (`drawn` none) or a box on the screen, as fractions of it: pins a comment and captures its part.
    pub fn sim_comments_pin(&mut self, point: Point, drawn: Option<(f64, f64)>) {
        let (Some(g), Some(chat)) = (screen(self), self.simulator.chat.clone()) else { return };
        let Some(v) = self.simulator.viewer.as_ref() else { return };
        let device =
            model::Device { name: v.device.name.clone(), runtime: Some(v.device.runtime_label()).filter(|label| !label.is_empty()) };
        let device_id = v.device.id.clone();
        let area = model::area(point, (f64::from(g.width), f64::from(g.height)), drawn.map(|(w, h)| Area { x: point.x, y: point.y, w, h }));
        let key = new_key();
        self.sim_comments_close();
        let comments = &mut self.simulator.comments;
        comments.drafts.push(Draft {
            key: key.clone(),
            chat,
            device_id,
            device,
            point,
            area,
            drawn: drawn.is_some(),
            text: String::new(),
            png: None,
            thumb: None,
            pending: true,
            error: None,
            screen: (g.width, g.height),
        });
        comments.open = Some(key.clone());
        comments.edit = TextEdit::default();
        self.sim_comments_capture(&key);
    }

    fn sim_comments_capture(&mut self, key: &str) {
        let Some(v) = self.simulator.viewer.as_ref().filter(|v| v.frames) else {
            return self.sim_comments_landed(key, Err(shot::NOT_SHOWING.into()));
        };
        if !v.decoding {
            let result = v.screen.pixels.to_rgba().ok_or_else(|| shot::NOT_SHOWING.to_owned());
            return self.sim_comments_landed(key, result);
        }
        let (Some(id), true) = (v.id.clone(), v.offers_image()) else { return self.sim_comments_landed(key, Err(shot::NOTHING.into())) };
        let (computer, key) = (v.computer.clone(), key.to_owned());
        let args = FrameRequest { format: Some(Format::Image), reduced: false }.args(&id, 0);
        self.simulator_call(LANE, &computer, "simulator:frame", args, WAIT, move |s, answer| {
            let still = answer.map_err(|_| shot::FAILED.to_owned()).and_then(|frame| decode_still(&frame));
            s.sim_comments_landed(&key, still);
            true
        });
    }

    fn sim_comments_landed(&mut self, key: &str, frame: Result<(u32, u32, Vec<u8>), String>) {
        let Some(g) = screen(self) else { return };
        let Some(draft) = self.simulator.comments.drafts.iter_mut().find(|draft| draft.key == key) else { return };
        draft.pending = false;
        if (draft.screen.0 - g.width).abs() > 1.0 || (draft.screen.1 - g.height).abs() > 1.0 {
            draft.error = Some(shot::CHANGED.to_owned());
            return;
        }
        match frame.and_then(|(width, height, rgba)| shot::cut(width, height, rgba, &g, draft.area)) {
            Ok(done) => {
                draft.thumb = Some(Pixels::from_rgba(done.width, done.height, done.rgba));
                draft.png = Some(done.png);
            }
            Err(error) => draft.error = Some(error),
        }
    }

    /// Hands every written comment whose capture is ready to the agent, with the captures, in the order the message
    /// numbers them.
    pub fn sim_comments_send(&mut self) {
        self.simulator.comments.flush_open();
        let Some(chat) = self.simulator.chat.clone() else { return };
        let comments = &self.simulator.comments;
        if comments.sending {
            return;
        }
        let ready: Vec<model::Comment> = comments
            .ready(&chat)
            .into_iter()
            .map(|draft| model::Comment {
                id: draft.key.clone(),
                device: draft.device.clone(),
                point: draft.point,
                area: draft.area,
                drawn: draft.drawn,
                text: comments.text_of(draft).to_owned(),
            })
            .collect();
        let batch: Vec<model::Comment> = model::in_order(&ready).into_iter().take(SEND_AT_ONCE).collect();
        if batch.is_empty() {
            return;
        }
        let images: Vec<OutgoingImage> = batch
            .iter()
            .filter_map(|comment| {
                comments.drafts.iter().find(|draft| draft.key == comment.id).and_then(|draft| draft.png.as_ref()).map(|png| (comment, png))
            })
            .enumerate()
            .map(|(index, (comment, png))| OutgoingImage {
                index: index as u64 + 1,
                name: model::image_name(&comment.id).into(),
                path: None,
                bytes: png.len(),
                data: Some(png.as_slice().into()),
            })
            .collect();
        let text = model::message(&batch);
        let comments = &mut self.simulator.comments;
        comments.sending = true;
        comments.failed = false;
        let sent = self.composer_send_with(&text, images);
        let comments = &mut self.simulator.comments;
        comments.sending = false;
        if !sent {
            comments.failed = true;
            return;
        }
        let gone: Vec<&str> = batch.iter().map(|comment| comment.id.as_str()).collect();
        comments.drafts.retain(|draft| !gone.contains(&draft.key.as_str()));
        comments.open = None;
        comments.edit = TextEdit::default();
        comments.commenting = false;
    }
}

impl Comments {
    fn flush_open(&mut self) {
        let text = self.edit.text.clone();
        if let Some(draft) = self.open.as_ref().and_then(|key| self.drafts.iter_mut().find(|draft| &draft.key == key)) {
            draft.text = text;
        }
    }
}

fn decode_still(frame: &Value) -> Result<(u32, u32, Vec<u8>), String> {
    use base64::Engine;
    let data = frame.get("data").and_then(Value::as_str).ok_or(shot::FAILED)?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|_| shot::FAILED.to_owned())?;
    let picture = image::load_from_memory(&bytes).map_err(|_| shot::FAILED.to_owned())?.to_rgba8();
    let (width, height) = picture.dimensions();
    Ok((width, height, picture.into_raw()))
}
