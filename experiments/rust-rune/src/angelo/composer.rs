use std::path::PathBuf;

use rune::{ClipboardContent, El, Key, Tx, col, el, row, text};
use serde_json::{Value, json};

use super::{INPUT, SEND};
use crate::app::State;
use crate::data::LOCAL;
use crate::icons;
use crate::theme::Look;
use crate::theme::elevation::{shadow_card, with_shadows};
use crate::theme::metrics::RADIUS_WINDOW;
use crate::theme::typography::{TEXT_12, TEXT_13};
use crate::ui::button::{Button, IconButton, Size, Variant};
use crate::ui::field::entry;
use crate::workspace::chat::composer::attachments::{self, Attachment, ERROR_PASTE, ERROR_SIZE, ERROR_TYPE, MAX_IMAGE_BYTES};

const MAX_IMAGES: usize = 10;

fn image_payload(images: &[Attachment]) -> anyhow::Result<Vec<Value>> {
    attachments::outgoing_images(images)
        .iter()
        .map(|image| {
            let disk;
            let bytes = if let Some(data) = &image.data {
                data.as_ref()
            } else {
                let path = image.path.as_deref().ok_or_else(|| anyhow::anyhow!(ERROR_PASTE))?;
                disk = std::fs::read(path).map_err(|error| anyhow::anyhow!("Couldn't read {}: {error}", image.name))?;
                &disk
            };
            anyhow::ensure!(bytes.len() <= MAX_IMAGE_BYTES, ERROR_SIZE);
            let data = crate::settings::projects::general::icon_data_url(bytes).map_err(|_| anyhow::anyhow!(ERROR_TYPE))?;
            Ok(json!({"id": format!("image-{}", image.index), "name": image.name.as_ref(), "dataUrl": data}))
        })
        .collect()
}

impl State {
    pub fn angelo_send(&mut self, text: &str) {
        self.angelo_send_message(text.trim(), Vec::new(), None, false);
    }

    fn angelo_send_message(&mut self, body: &str, images: Vec<Value>, reply: Option<&str>, composer: bool) {
        if (body.is_empty() && images.is_empty()) || self.angelo.sending {
            return;
        }
        self.angelo.sending = true;
        self.angelo.error = None;
        let mut options = json!({ "permissionMode": self.settings.store.default_permission_mode });
        if !images.is_empty() {
            options["images"] = json!(images);
        }
        if let Some(reply) = reply {
            options["replyTo"] = json!(reply);
        }
        self.settings_request(SEND, LOCAL, "orchestrator:send", json!([body, options]), move |s, answer| {
            s.angelo.sending = false;
            match answer {
                Ok(value) => {
                    if composer {
                        s.angelo.draft = rune::TextEdit::default();
                        s.angelo.draft.focused = true;
                        s.angelo.images.clear();
                        s.angelo.image_error = None;
                        s.angelo.reply = None;
                    }
                    s.angelo_sent(&value);
                    s.angelo_read();
                }
                Err(error) => s.angelo.error = Some(error.to_string()),
            }
        });
    }

    pub fn angelo_submit(&mut self) {
        if self.angelo.sending {
            return;
        }
        if self.angelo.reply.is_none() && self.angelo.images.is_empty() && self.angelo_typed_answer() {
            return;
        }
        let body = self.angelo.draft.text.trim().to_owned();
        let reply = self.angelo.reply.as_ref().map(|message| message.id.clone());
        match image_payload(&self.angelo.images) {
            Ok(images) => self.angelo_send_message(&body, images, reply.as_deref(), true),
            Err(error) => self.angelo.image_error = Some(error.to_string()),
        }
    }

    pub(super) fn angelo_attach(&mut self, paths: &[PathBuf]) {
        if self.angelo.sending {
            return;
        }
        self.angelo.image_error = None;
        for path in paths {
            if self.angelo.images.len() >= MAX_IMAGES {
                self.angelo.image_error = Some(format!("Attach up to {MAX_IMAGES} images."));
                break;
            }
            let attachment = Attachment::file(path);
            if attachment.thumb.is_none() {
                self.angelo.image_error = Some(ERROR_TYPE.into());
            } else if attachment.bytes > MAX_IMAGE_BYTES {
                self.angelo.image_error = Some(ERROR_SIZE.into());
            } else {
                self.angelo.images.push(attachment);
            }
        }
    }

    fn angelo_paste(&mut self, content: &ClipboardContent) -> bool {
        if let Some(image) = content.image() {
            if !self.angelo.sending {
                let bytes = image.png();
                let error = if self.angelo.images.len() >= MAX_IMAGES {
                    Some(format!("Attach up to {MAX_IMAGES} images."))
                } else if bytes.is_empty() {
                    Some(ERROR_PASTE.into())
                } else if bytes.len() > MAX_IMAGE_BYTES {
                    Some(ERROR_SIZE.into())
                } else {
                    let index = self.angelo.images.len() as u64 + 1;
                    self.angelo.images.push(Attachment::pasted(index, image.size(), bytes));
                    None
                };
                self.angelo.image_error = error;
            }
            return true;
        }
        if content.files().is_empty() {
            return false;
        }
        self.angelo_attach(content.files());
        true
    }
}

pub(super) fn quote(message: &super::Message) -> String {
    if !message.text.is_empty() {
        message.text.clone()
    } else if let Some(brief) = &message.brief {
        brief.summary.clone()
    } else if message.images > 0 {
        photos(message.images)
    } else {
        "Message".into()
    }
}

pub(super) fn photos(count: u32) -> String {
    if count == 1 { "1 image".into() } else { format!("{count} images") }
}

fn reply_bar(s: &State, look: Look, message: &super::Message) -> El {
    let who = if message.role == "user" { "yourself" } else { &s.angelo.snapshot.name };
    row()
        .key("angelo/reply")
        .w_full()
        .gap(8.0)
        .items_center()
        .child(el().w(2.0).h(32.0).radius(1.0).fill(look.t.accent))
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .child(text(format!("Replying to {who}")).font(look.ui(TEXT_12)).color(look.t.ink2))
                .child(text(quote(message)).font(look.ui(TEXT_12)).color(look.t.ink3).truncate()),
        )
        .child(
            IconButton::new("angelo/reply-cancel", &icons::CANCEL_01, "Cancel reply")
                .disabled(s.angelo.sending)
                .on_press(|s: &mut State, tx| {
                    s.angelo.reply = None;
                    tx.focus(INPUT, false);
                })
                .build(look),
        )
}

pub(super) fn composer(s: &State, look: Look, large: bool) -> El {
    let name = &s.angelo.snapshot.name;
    let placeholder = format!("Message {name}…");
    let input = entry(
        look,
        &s.angelo.draft,
        look.ui(TEXT_13),
        if s.angelo.reply.is_some() || !s.angelo.images.is_empty() { placeholder } else { s.angelo_placeholder() },
    )
    .key(INPUT)
    .label(format!("Message {name}"))
    .w_full()
    .on_edit(|s: &mut State| &mut s.angelo.draft)
    .on_input_paste(|s: &mut State, content, _| s.angelo_paste(content))
    .on_key_preview(|s: &mut State, ev, _: &mut Tx| {
        if ev.key == Key::Escape && s.angelo.reply.is_some() && !s.angelo.sending {
            s.angelo.reply = None;
            return true;
        }
        if ev.key == Key::Escape && s.angelo.pane.is_some() && !s.surfaces.any_open() {
            s.angelo_close_pane();
            return true;
        }
        if ev.key == Key::Enter && !(ev.mods.shift || ev.mods.alt || ev.mods.cmd || ev.mods.ctrl) {
            s.angelo_submit();
            return true;
        }
        false
    })
    .disabled(s.angelo.sending);
    let tools = row()
        .gap(4.0)
        .center_y()
        .child(
            IconButton::new("angelo/attach", &icons::ATTACHMENT_01, "Attach images")
                .disabled(s.angelo.sending)
                .on_press(|_: &mut State, tx| {
                    crate::platform::dialogs::attach_files(tx, |s, paths, tx| {
                        s.angelo_attach(&paths);
                        tx.focus(INPUT, false);
                    })
                })
                .build(look),
        )
        .child(
            Button::new("angelo/send", "Send")
                .size(Size::Sm)
                .variant(Variant::Primary)
                .disabled(s.angelo.sending || (s.angelo.draft.text.trim().is_empty() && s.angelo.images.is_empty()))
                .on_press(|s: &mut State, tx| {
                    s.angelo_submit();
                    tx.focus(INPUT, false);
                })
                .build(look),
        );
    let box_ = col()
        .key("angelo/box")
        .w_full()
        .min_h(if large { 96.0 } else { 52.0 })
        .px(14.0)
        .py(10.0)
        .gap(6.0)
        .radius(RADIUS_WINDOW)
        .fill(look.t.surface)
        .on_drop_files(|s: &mut State, paths, _| s.angelo_attach(paths))
        .children(super::queue::view(s, look))
        .children(super::queue::hidden_note(s, look))
        .children(s.angelo.reply.as_ref().map(|message| reply_bar(s, look, message)))
        .children(attachments::strip(&s.angelo.images, look, "angelo", |s, i| {
            if !s.angelo.sending && i < s.angelo.images.len() {
                s.angelo.images.remove(i);
                s.angelo.image_error = None;
            }
        }))
        .children(s.angelo.image_error.as_ref().map(|error| text(error.clone()).font(look.ui(TEXT_12)).color(look.t.red_ink).wrap()))
        .child(row().w_full().gap(8.0).center_y().child(col().grow(1.0).min_w(0.0).child(input)).child(tools));
    with_shadows(box_, shadow_card(look.t))
}
