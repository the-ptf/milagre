//! Paradise, the Artifact panel's canvas of a Chat's designs (`ArtifactDock`, `ArtifactCanvas`, `dock-feedback`):
//! every design as a frame on a pannable, zoomable board, its versions, Choose and Delete, comment pins sent to the
//! agent, a new version replayed in under the agent's named cursor, and the Project library's pages. The Designs page
//! (`design-library/`) is [`page`].

pub mod board;
mod canvas;
mod comments;
mod frame;
pub mod glyphs;
pub mod home;
pub mod live;
pub mod model;
pub mod page;
#[cfg(test)]
mod page_tests;
pub mod render;
pub mod scenes;
#[cfg(test)]
mod tests;

use std::collections::HashMap;
use std::sync::Arc;

use rune::{TextEdit, Tx};
use serde_json::{Value, json};

use self::board::View;
use self::model::{Comment, Loaded, Row, Summary};
use crate::app::State;
use crate::logic::design_layout::{DesignDocument, Layout, layout as design_layout, node_at};
use crate::logic::identity::scopes::{computer_of_key, unqualify_key};
use crate::workspace::dock::PanelKind;

pub use self::canvas::{content, expanded_card};

/// How often the open panel reads the list again, in seconds, for versions an agent saves meanwhile.
const REFRESH: f64 = 3.0;

/// The canvas's tool (`CanvasTool`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Tool {
    #[default]
    Pointer,
    Hand,
    Comment,
}

/// What the panel shows: the Chat's designs, or a page of the Project library (`DockPage`).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum Page {
    #[default]
    Canvas,
    Library(String),
    /// Every library page, one row each: the Designs page's All designs.
    LibraryAll,
}

/// A page of the Project library (`DesignLibraryPage`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct LibraryPage {
    pub id: String,
    pub name: String,
    pub designs: Vec<Summary>,
}

impl LibraryPage {
    pub fn list(value: &Value) -> Vec<LibraryPage> {
        value
            .get("pages")
            .and_then(Value::as_array)
            .map(|pages| {
                pages
                    .iter()
                    .filter_map(|p| {
                        Some(LibraryPage {
                            id: p.get("id")?.as_str()?.to_owned(),
                            name: p.get("name").and_then(Value::as_str).unwrap_or_default().to_owned(),
                            designs: model::Summary::list(p.get("designs").unwrap_or(&Value::Null)),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default()
    }
}

/// One version read with `artifact:get`: what the frame draws and the JSON a replay steps through.
#[derive(Clone, Debug)]
pub struct Shown {
    pub loaded: Loaded,
    pub json: Arc<Value>,
    pub layout: Option<Arc<Layout>>,
}

impl Shown {
    pub fn read(value: Value) -> Option<Shown> {
        let loaded = Loaded::from_json(&value)?;
        let layout = loaded.document.as_deref().map(|doc| Arc::new(design_layout(doc)));
        Some(Shown { loaded, json: Arc::new(value), layout })
    }
}

/// A drawn step of a replay: the document, its layout and the layers it changed.
pub type Step = (Arc<DesignDocument>, Arc<Layout>, Vec<String>);

/// A new version replaying in, layer group by layer group (`useLiveDesign`'s replay).
#[derive(Clone, Debug)]
pub struct Replay {
    pub id: String,
    pub version: u64,
    pub steps: Vec<Step>,
    pub start: f64,
    pub agent: String,
}

impl Replay {
    /// The step showing at `clock`, `None` before the first and once the last has shown its time.
    pub fn step(&self, clock: f64) -> Option<usize> {
        let at = clock - self.start - live::FIRST_STEP;
        let index = if at < 0.0 { 0 } else { (at / live::step_time(self.steps.len())) as usize };
        (index < self.steps.len()).then_some(index)
    }
}

/// The panel's state: the Chat it shows, what it read, the view and every choice on it.
#[derive(Default)]
pub struct Designs {
    /// The Chat's row key the list belongs to.
    pub chat: Option<String>,
    pub page: Page,
    /// `None` while the first read is out.
    pub list: Option<Result<Vec<Summary>, String>>,
    pub library: Vec<LibraryPage>,
    pub docs: HashMap<(String, u64), Result<Shown, String>>,
    pub comments: Vec<Comment>,
    /// The view the user moved to; `None` fits every design.
    pub view: Option<View>,
    pub tool: Tool,
    /// A design shown at an older version than its latest.
    pub versions: HashMap<String, u64>,
    /// The design whose body takes clicks.
    pub active: Option<String>,
    /// The choice sent to the agent.
    pub chosen: Option<(String, u64)>,
    /// A design whose Delete asks to confirm, and whether the delete is out.
    pub deleting: Option<(String, bool)>,
    pub frame_errors: HashMap<String, String>,
    /// The comment being written.
    pub draft: Option<Comment>,
    pub draft_text: TextEdit,
    /// The sent comment whose card is open.
    pub open: Option<String>,
    pub reply: TextEdit,
    pub editing: Option<TextEdit>,
    pub show_resolved: bool,
    pub sending: bool,
    pub error: Option<String>,
    pub expanded: bool,
    /// A design to fit once its size is known (a transcript card's Open).
    pub focus: Option<String>,
    pub replay: Option<Replay>,
    /// The latest version each design had when last read, to replay one an agent saves.
    pub seen: HashMap<String, u64>,
    /// The view when a pan began.
    pub pan: Option<View>,
    /// The area a comment-mode drag is marking: the design and its corners, fractions of its screen.
    pub marking: Option<(String, f32, f32, f32, f32)>,
    /// The Designs page, open on a Project's path.
    pub library_page: Option<String>,
    pub home: page::Home,
    pub hover: Option<String>,
    pub hover_controls: Option<String>,
    pub clock: f64,
    pub listed_at: f64,
    pub size: Option<(f32, f32)>,
    /// `design-library:changed` pushes the Designs page has read up to.
    pub library_pushes: u64,
}

/// The daemon's Chat id and computer for the row key `key` (`<scope>#<id>`).
pub fn chat_of(key: &str) -> Option<(String, String)> {
    let (scope, id) = key.rsplit_once('#')?;
    Some((format!("{}#{id}", unqualify_key(scope)), computer_of_key(scope).to_owned()))
}

/// The Project path the Chat `key` belongs to, for its Project library.
pub fn project_of(key: &str) -> Option<String> {
    key.rsplit_once('#').map(|(scope, _)| unqualify_key(scope))
}

impl Designs {
    /// Whether the pointer is on the design or on its controls, which may hang past its edge.
    pub fn hovered(&self, id: &str) -> bool {
        self.hover.as_deref() == Some(id) || self.hover_controls.as_deref() == Some(id)
    }

    /// The designs the panel shows: the Chat's, or the library page's.
    pub fn designs(&self) -> Vec<Summary> {
        match &self.page {
            Page::Canvas => self
                .list
                .as_ref()
                .and_then(|l| l.as_ref().ok())
                .map(|l| l.iter().filter(|d| !d.html).cloned().collect())
                .unwrap_or_default(),
            Page::Library(id) => self.library.iter().find(|p| &p.id == id).map(|p| p.designs.clone()).unwrap_or_default(),
            Page::LibraryAll => {
                self.library.iter().flat_map(|p| p.designs.iter().map(|d| Summary { group: Some(p.name.clone()), ..d.clone() })).collect()
            }
        }
    }

    pub fn rows(&self) -> Vec<Row> {
        model::rows(&self.designs())
    }

    pub fn library_open(&self) -> bool {
        matches!(self.page, Page::Library(_) | Page::LibraryAll)
    }

    /// The version `design` shows: the one picked, else its latest.
    pub fn version_of(&self, design: &Summary) -> u64 {
        self.versions.get(&design.id).copied().unwrap_or(design.version)
    }

    pub fn shown(&self, design: &Summary) -> Option<&Result<Shown, String>> {
        self.docs.get(&(design.id.clone(), self.version_of(design)))
    }

    /// A design's screen size: its loaded version's, else the list's.
    pub fn size_of(&self, design: &Summary) -> (f64, f64) {
        match self.shown(design) {
            Some(Ok(shown)) => (shown.loaded.width, shown.loaded.height),
            _ => (design.width, design.height),
        }
    }

    fn sizes(&self) -> HashMap<String, (f64, f64)> {
        self.designs().iter().map(|d| (d.id.clone(), self.size_of(d))).collect()
    }

    /// The view drawn in a canvas `width` by `height`: the one the user moved to, or every design fitted.
    pub fn view_in(&self, width: f64, height: f64) -> View {
        if let Some(view) = self.view {
            return view;
        }
        let sizes = self.sizes();
        board::fit(&self.rows(), self.focus.as_deref(), width, height, |id| sizes.get(id).copied().unwrap_or((1280.0, 800.0)))
            .unwrap_or_default()
    }

    /// The sent comments, kept and not deleted, the resolved ones only while shown.
    pub fn pins(&self) -> Vec<&Comment> {
        self.comments.iter().filter(|c| !c.deleted && (self.show_resolved || !c.resolved || self.open.as_ref() == Some(&c.id))).collect()
    }
}

fn request_args(s: &State, extra: Value) -> Option<(String, Value)> {
    let key = s.designs.chat.as_deref()?;
    let (chat_id, computer) = chat_of(key)?;
    let mut args = extra;
    match &s.designs.page {
        Page::Canvas => args["chatId"] = json!(chat_id),
        Page::Library(_) | Page::LibraryAll => args["projectPath"] = json!(project_of(key)?),
    }
    Some((computer, json!([args])))
}

fn chat_args(s: &State, extra: Value) -> Option<(String, Value)> {
    let key = s.designs.chat.as_deref()?;
    let (chat_id, computer) = chat_of(key)?;
    let mut args = extra;
    args["chatId"] = json!(chat_id);
    Some((computer, json!([args])))
}

impl State {
    /// Opens the panel on the design `id` (a transcript card's Open): its frame fitted once it is laid out.
    pub fn designs_focus(&mut self, id: &str) {
        self.designs.page = Page::Canvas;
        self.designs.focus = Some(id.to_owned());
        self.designs.view = None;
        self.designs.versions.remove(id);
        self.open_dock(PanelKind::Artifacts);
    }

    pub fn designs_stage(&mut self, page: Page, expanded: bool) {
        self.designs.expanded = expanded;
        if self.designs.chat != *self.open {
            self.designs_reset((*self.open).clone());
            self.designs_load();
        }
        self.designs_page(page);
    }

    fn designs_reset(&mut self, chat: Option<String>) {
        let expanded = self.designs.expanded;
        *self.designs = Designs { chat, expanded, ..Designs::default() };
    }

    /// Reads the list, the comments and the library for the open Chat.
    pub fn designs_load(&mut self) {
        let Some(key) = self.designs.chat.clone() else { return };
        let Some((chat_id, computer)) = chat_of(&key) else { return };
        self.designs.listed_at = self.designs.clock;
        let k = key.clone();
        self.settings_request("designs/list", &computer, "artifact:list", json!([{ "chatId": chat_id }]), move |s, answer| {
            if s.designs.chat.as_deref() != Some(k.as_str()) {
                return;
            }
            s.designs_listed(answer.map(|v| Summary::list(&v)).map_err(|e| e.to_string()));
        });
        let k = key.clone();
        self.settings_request("designs/comments", &computer, "artifact:comments", json!([{ "chatId": chat_id }]), move |s, answer| {
            if s.designs.chat.as_deref() == Some(k.as_str())
                && let Ok(value) = answer
            {
                s.designs.comments = Comment::list(&value);
            }
        });
        let Some(project) = project_of(&key) else { return };
        self.settings_request(
            "designs/library",
            &computer,
            "design-library:list",
            json!([{ "projectPath": project }]),
            move |s, answer| {
                if s.designs.chat.as_deref() == Some(key.as_str())
                    && let Ok(value) = answer
                {
                    s.designs.library = LibraryPage::list(&value);
                }
            },
        );
    }

    fn designs_listed(&mut self, list: Result<Vec<Summary>, String>) {
        if let Ok(designs) = &list {
            for design in designs.iter().filter(|d| !d.html) {
                let before = self.designs.seen.insert(design.id.clone(), design.version);
                if let Some(before) = before.filter(|b| *b < design.version)
                    && let Some(Ok(old)) = self.designs.docs.get(&(design.id.clone(), before))
                {
                    let old = old.json.clone();
                    self.designs_replay(design.id.clone(), design.version, old);
                }
            }
        }
        self.designs.list = Some(list);
    }

    fn designs_replay(&mut self, id: String, version: u64, before: Arc<Value>) {
        let Some((computer, args)) = chat_args(self, json!({ "id": id, "version": version })) else { return };
        self.settings_request(format!("designs/replay/{id}"), &computer, "artifact:get", args, move |s, answer| {
            let Ok(value) = answer else { return };
            let Some(after) = value.get("document") else { return };
            let steps: Vec<Step> = live::design_replay(&before, after, live::MAX_STEPS)
                .into_iter()
                .filter_map(|step| {
                    let doc = DesignDocument::from_json(&step.document).ok()?;
                    let layout = Arc::new(design_layout(&doc));
                    Some((Arc::new(doc), layout, step.changed))
                })
                .collect();
            if let Some(shown) = Shown::read(value.clone()) {
                s.designs.docs.insert((id.clone(), version), Ok(shown));
            }
            if !steps.is_empty() {
                let agent = s.designs_agent_name();
                s.designs.replay = Some(Replay { id, version, steps, start: s.designs.clock, agent });
            }
        })
    }

    /// Reads each shown version the panel hasn't yet.
    fn designs_fetch(&mut self) {
        let wanted: Vec<(String, u64)> = self
            .designs
            .designs()
            .iter()
            .map(|d| (d.id.clone(), self.designs.version_of(d)))
            .filter(|k| !self.designs.docs.contains_key(k))
            .collect();
        for (id, version) in wanted {
            let slot = format!("designs/get/{id}/{version}");
            if self.settings_loading(&slot) {
                continue;
            }
            let Some((computer, args)) = request_args(self, json!({ "id": id, "version": version })) else { return };
            let page = self.designs.page.clone();
            self.settings_request(slot, &computer, "artifact:get", args, move |s, answer| {
                if s.designs.page != page {
                    return;
                }
                let shown = answer
                    .map_err(|e| e.to_string())
                    .and_then(|value| Shown::read(value).ok_or_else(|| "That design didn't load.".to_owned()));
                s.designs.docs.insert((id, version), shown);
            });
        }
    }

    pub fn designs_page(&mut self, page: Page) {
        if self.designs.page == page {
            return;
        }
        self.designs.page = page;
        self.designs.view = None;
        self.designs.active = None;
        self.designs.versions.clear();
        self.designs.draft = None;
        self.designs.open = None;
        if self.designs.library_open() && self.designs.tool == Tool::Comment {
            self.designs.tool = Tool::Pointer;
        }
    }

    /// Shows `id` at `version`, `None` for its latest (`onVersion`).
    pub fn designs_version(&mut self, id: &str, version: Option<u64>) {
        match version {
            Some(v) => self.designs.versions.insert(id.to_owned(), v),
            None => self.designs.versions.remove(id),
        };
    }

    pub fn designs_zoom_by(&mut self, factor: f64, size: (f32, f32)) {
        let view = self.designs.view_in(size.0 as f64, size.1 as f64);
        self.designs.view = Some(view.zoom_at(factor, size.0 as f64 / 2.0, size.1 as f64 / 2.0));
    }

    pub fn designs_zoom_to(&mut self, scale: f64, size: (f32, f32)) {
        let view = self.designs.view_in(size.0 as f64, size.1 as f64);
        self.designs.view = Some(view.zoom_at(scale / view.scale, size.0 as f64 / 2.0, size.1 as f64 / 2.0));
    }

    pub fn designs_fit(&mut self) {
        self.designs.view = None;
        self.designs.focus = None;
    }

    pub fn designs_tool(&mut self, tool: Tool) {
        let library = self.designs.library_open();
        let d = &mut self.designs;
        d.tool = if tool == Tool::Comment && library { Tool::Pointer } else { tool };
        if d.tool != Tool::Comment {
            d.draft = None;
        }
        d.active = None;
    }

    pub fn designs_toggle_comment(&mut self) {
        let next = if self.designs.tool == Tool::Comment { Tool::Pointer } else { Tool::Comment };
        self.designs_tool(next);
    }

    /// Escape: closes the open comment, leaves comment mode, lets go of the active design, else closes the panel.
    pub fn designs_escape(&mut self) {
        let d = &mut self.designs;
        if d.draft.is_some() || d.open.is_some() {
            d.draft = None;
            d.open = None;
            d.editing = None;
        } else if d.tool == Tool::Comment {
            d.tool = Tool::Pointer;
        } else if d.active.is_some() {
            d.active = None;
        } else if d.deleting.is_some() {
            d.deleting = None;
        } else {
            self.dock.close(PanelKind::Artifacts);
        }
    }

    /// Choose, or Unchoose (`designFeedbackMessage({ choice })`).
    pub fn designs_choose(&mut self, id: &str, title: &str, version: u64) {
        if self.designs.chosen.as_ref().is_some_and(|(i, v)| i == id && *v == version) {
            return;
        }
        if self.composer_send_text(&model::choice_message(id, title, version)) {
            self.designs.chosen = Some((id.to_owned(), version));
            self.designs.error = None;
        } else {
            self.designs.error = Some("The choice didn't send. Try again.".into());
        }
    }

    pub fn designs_delete(&mut self, id: &str) {
        let Some((computer, args)) = request_args(self, json!({ "id": id })) else { return };
        self.designs.deleting = Some((id.to_owned(), true));
        self.designs.frame_errors.remove(id);
        let id = id.to_owned();
        self.settings_request(format!("designs/delete/{id}"), &computer, "artifact:delete", args, move |s, answer| {
            s.designs.deleting = None;
            match answer {
                Ok(_) => {
                    if let Some(Ok(list)) = &mut s.designs.list {
                        list.retain(|d| d.id != id);
                    }
                    for page in &mut s.designs.library {
                        page.designs.retain(|d| d.id != id);
                    }
                    s.designs.library.retain(|p| !p.designs.is_empty());
                    if s.designs.chosen.as_ref().is_some_and(|(c, _)| *c == id) {
                        s.designs.chosen = None;
                    }
                    s.designs.comments.retain(|c| c.design != id);
                }
                Err(error) => {
                    s.designs.frame_errors.insert(id, error.to_string());
                }
            }
        });
    }

    /// A press on a design's body in comment mode: a draft pin at `(x, y)`, fractions of its screen.
    pub fn designs_pin(&mut self, design: &Summary, x: f64, y: f64, area: Option<(f64, f64)>) {
        let version = self.designs.version_of(design);
        let node_id = match (area, self.designs.docs.get(&(design.id.clone(), version))) {
            (None, Some(Ok(Shown { loaded: Loaded { document: Some(doc), .. }, layout: Some(layout), .. }))) => {
                node_at(doc, layout, x * doc.width, y * doc.height).map(|i| doc.nodes[i].id.clone())
            }
            _ => None,
        };
        let seed = (self.designs.clock * 1000.0) as u64 ^ (x.to_bits() >> 7) ^ y.to_bits() ^ self.designs.comments.len() as u64;
        self.designs.draft = Some(Comment {
            id: model::comment_id(seed),
            design: design.id.clone(),
            version,
            title: design.title.clone(),
            x,
            y,
            area,
            node_id,
            ..Comment::default()
        });
        self.designs.draft_text = TextEdit::default();
        self.designs.open = None;
        self.designs.error = None;
    }

    /// Sends the draft: the message through the composer, then the pin to the host (`sendPin`).
    pub fn designs_send_pin(&mut self) {
        let Some(mut comment) = self.designs.draft.clone() else { return };
        comment.text = self.designs.draft_text.text.trim().to_owned();
        if comment.text.is_empty() {
            return;
        }
        if !self.composer_send_text(&model::comment_message(&comment)) {
            self.designs.error = Some("The comment didn't send. Try again.".into());
            return;
        }
        let Some((computer, args)) = chat_args(self, json!({ "comments": [comment.to_json()] })) else { return };
        self.designs.draft = None;
        self.designs.draft_text = TextEdit::default();
        comment.created_at = crate::data::review::pr::now_ms();
        self.designs.comments.push(comment);
        self.designs.sending = true;
        self.settings_request("designs/add-comments", &computer, "artifact:add-comments", args, |s, answer| {
            s.designs.sending = false;
            match answer {
                Ok(value) => s.designs.comments = Comment::list(&value),
                Err(_) => s.designs.error = Some("That change didn't save. Try again.".into()),
            }
        });
    }

    fn designs_comment_call(&mut self, method: &str, extra: Value) {
        let Some((computer, args)) = chat_args(self, extra) else { return };
        self.settings_request(format!("designs/{method}"), &computer, method, args, |s, answer| match answer {
            Ok(value) => s.designs.comments = Comment::list(&value),
            Err(_) => s.designs.error = Some("That change didn't save. Try again.".into()),
        });
    }

    /// Replies under the open comment: the message, then the reply on the host.
    pub fn designs_reply(&mut self) {
        let text = self.designs.reply.text.trim().to_owned();
        let Some(comment) = self.designs.open.as_ref().and_then(|id| self.designs.comments.iter().find(|c| &c.id == id)).cloned() else {
            return;
        };
        if text.is_empty() {
            return;
        }
        if !self.composer_send_text(&model::reply_message(&comment, &text)) {
            self.designs.error = Some("The reply didn't send. Try again.".into());
            return;
        }
        self.designs.reply = TextEdit::default();
        self.designs_comment_call("artifact:reply-comment", json!({ "id": comment.id, "text": text }));
    }

    pub fn designs_resolve(&mut self, id: &str, resolved: bool) {
        if let Some(c) = self.designs.comments.iter_mut().find(|c| c.id == id) {
            c.resolved = resolved;
        }
        self.designs_comment_call("artifact:update-comment", json!({ "id": id, "resolved": resolved }));
    }

    pub fn designs_save_edit(&mut self) {
        let (Some(id), Some(edit)) = (self.designs.open.clone(), self.designs.editing.take()) else { return };
        let text = edit.text.trim().to_owned();
        let Some(c) = self.designs.comments.iter_mut().find(|c| c.id == id) else { return };
        if text.is_empty() || text == c.text {
            return;
        }
        c.text = text.clone();
        self.designs_comment_call("artifact:update-comment", json!({ "id": id, "text": text }));
    }

    pub fn designs_delete_comment(&mut self, id: &str) {
        if let Some(c) = self.designs.comments.iter_mut().find(|c| c.id == id) {
            c.deleted = true;
        }
        self.designs.open = None;
        self.designs_comment_call("artifact:delete-comment", json!({ "id": id }));
    }

    pub fn designs_open_pin(&mut self, id: &str) {
        let d = &mut self.designs;
        d.open = if d.open.as_deref() == Some(id) { None } else { Some(id.to_owned()) };
        d.draft = None;
        d.editing = None;
        d.reply = TextEdit::default();
    }
}

/// Keeps the panel on the open Chat, reads what it lacks, refreshes the list, and drives a replay.
pub fn poll(s: &mut State, clock: f64, _tx: &mut Tx) -> bool {
    s.designs.clock = clock;
    let showing = s.dock.is_open(PanelKind::Artifacts) || s.designs_page_open();
    if !showing {
        return false;
    }
    let pushed = s.source.topic("design-library:changed");
    if pushed != s.designs.library_pushes {
        s.designs.library_pushes = pushed;
        if s.designs_page_open() {
            s.designs_home_load();
        }
    }
    if s.designs.chat != *s.open {
        let open = (*s.open).clone();
        s.designs_reset(open);
        s.designs_load();
        return true;
    }
    if !s.settings_loading("designs/list") && clock - s.designs.listed_at > REFRESH {
        let key = s.designs.chat.clone();
        if let Some((chat_id, computer)) = key.as_deref().and_then(chat_of) {
            s.designs.listed_at = clock;
            s.settings_request("designs/list", &computer, "artifact:list", json!([{ "chatId": chat_id }]), move |s, answer| {
                if s.designs.chat == key
                    && let Ok(value) = answer
                {
                    s.designs_listed(Ok(Summary::list(&value)));
                }
            });
        }
    }
    s.designs_fetch();
    match &s.designs.replay {
        Some(replay) if replay.step(clock).is_none() && clock - replay.start > live::FIRST_STEP => {
            s.designs.replay = None;
            true
        }
        Some(_) => true,
        None => false,
    }
}
