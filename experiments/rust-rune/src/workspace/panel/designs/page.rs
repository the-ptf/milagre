//! The Designs page (`DesignLibraryPage`): a Project's design system, its library pages and the Chats with designs,
//! in place of the Chat. The library's pages draw on Paradise in library mode, as `LibraryBoard` does.

use std::collections::HashMap;

use rune::{El, TextEdit, col, row, text};
use serde_json::{Value, json};

use super::model::Summary;
use super::{LibraryPage, Page, Shown, chat_of, home, project_of};
use crate::app::State;
use crate::icons;
use crate::routines::list::empty_state;
use crate::settings::projects::general::ago;
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CONTROL;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_13, weight};
use crate::ui::overlay::Layer;
use crate::ui::scroll::scroll_area;
use crate::workspace::dock::PanelKind;

/// `DESIGNS_COPY.title`.
pub const TITLE: &str = "Designs";
/// The rail's width (`w-60`).
pub const RAIL: f32 = 240.0;
/// The title row over the rail and the section.
pub const TOP_BAR: f32 = 32.0;
/// How many Recent edits the rail lists.
const RECENT: usize = 6;

/// The page's section (`Section`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Section {
    #[default]
    System,
    Library,
    Chats,
}

/// A Chat with designs, as `design-library:chats` lists it (`DesignLibraryChat`).
#[derive(Clone, Debug, PartialEq)]
pub struct ChatDesigns {
    pub chat_id: String,
    pub title: String,
    pub archived: bool,
    pub designs: Vec<Summary>,
}

impl ChatDesigns {
    pub fn list(value: &Value) -> Vec<ChatDesigns> {
        let Some(list) = value.as_array() else { return Vec::new() };
        list.iter()
            .filter_map(|c| {
                Some(ChatDesigns {
                    chat_id: c.get("chatId")?.as_str()?.to_owned(),
                    title: c.get("title").and_then(Value::as_str).unwrap_or_default().to_owned(),
                    archived: c.get("archived").and_then(Value::as_bool).unwrap_or(false),
                    designs: Summary::list(c.get("designs").unwrap_or(&Value::Null)),
                })
            })
            .collect()
    }
}

/// What the Designs page holds besides the library itself.
#[derive(Default)]
pub struct Home {
    pub section: Section,
    pub system: Option<Result<Value, String>>,
    pub chats: Option<Result<Vec<ChatDesigns>, String>>,
    pub query: TextEdit,
    /// Each Chat design's latest version, for its thumbnail, by Chat id and design id.
    pub thumbs: HashMap<(String, String), Result<Shown, String>>,
}

/// `filterDesignChats`: the Chats narrowed to the designs whose title, or whose Chat's title, holds `query`.
pub fn filter_chats(chats: &[ChatDesigns], query: &str) -> Vec<ChatDesigns> {
    let needle = query.trim().to_lowercase();
    if needle.is_empty() {
        return chats.to_vec();
    }
    chats
        .iter()
        .filter_map(|chat| {
            if chat.title.to_lowercase().contains(&needle) {
                return Some(chat.clone());
            }
            let designs: Vec<Summary> = chat.designs.iter().filter(|d| d.title.to_lowercase().contains(&needle)).cloned().collect();
            (!designs.is_empty()).then(|| ChatDesigns { designs, ..chat.clone() })
        })
        .collect()
}

/// `libraryRecentLine`: "Codex in Login flow · 2 h ago", "Designs · just now".
pub fn recent_line(design: &Summary, now: i64) -> String {
    let Some(edit) = design.edits.last() else { return String::new() };
    let who = match (&edit.chat_id, &edit.agent, &edit.chat) {
        (None, _, _) => "Designs".to_owned(),
        (Some(_), Some(agent), Some(chat)) => format!("{agent} in {chat}"),
        (Some(_), agent, chat) => agent.clone().or_else(|| chat.clone()).unwrap_or_else(|| "Another Chat".into()),
    };
    format!("{who} · {}", ago(edit.at, now))
}

/// `libraryRecent`: the library's designs by their last edit, newest first, at most `limit`, with their page.
pub fn recent(pages: &[LibraryPage], limit: usize) -> Vec<(&Summary, &LibraryPage)> {
    let mut out: Vec<(&Summary, &LibraryPage)> =
        pages.iter().flat_map(|p| p.designs.iter().filter(|d| !d.edits.is_empty()).map(move |d| (d, p))).collect();
    out.sort_by_key(|(d, _)| std::cmp::Reverse(d.edits.last().map_or(0, |e| e.at)));
    out.truncate(limit);
    out
}

/// `libraryPagesBySource`: which library page each Chat design is on, by Chat id and design id.
pub fn pages_by_source(pages: &[LibraryPage]) -> HashMap<(String, String), String> {
    let mut out = HashMap::new();
    for page in pages {
        for design in &page.designs {
            if let Some((chat, id)) = &design.from {
                out.insert((chat.clone(), id.clone()), page.name.clone());
            }
        }
    }
    out
}

/// Opens the Designs page on the open Chat's Project, at its Design system.
pub fn open(s: &mut State) {
    let Some(project) = s.designs.chat.as_deref().and_then(project_of) else { return };
    if s.routines.open {
        s.leave_routines();
    }
    s.designs.library_page = Some(project);
    s.designs.home = Home::default();
    s.designs.expanded = false;
    s.dock.close(PanelKind::Artifacts);
    s.designs_page(Page::LibraryAll);
    s.designs_home_load();
}

fn computer(s: &State) -> Option<(String, String)> {
    let key = s.designs.chat.as_deref()?;
    Some((chat_of(key)?.1, project_of(key)?))
}

impl State {
    pub fn designs_page_open(&self) -> bool {
        self.designs.library_page.is_some()
    }

    /// Back to the Chat.
    pub fn designs_page_close(&mut self) {
        self.designs.library_page = None;
        self.designs_page(Page::Canvas);
        if self.designs.chat != *self.open {
            let open = (*self.open).clone();
            self.designs_reset(open);
        }
    }

    /// A sidebar Project's Designs: the page on that Project, read through the open Chat when it is one of its
    /// Chats, else through the Project's scope alone.
    pub fn designs_page_for_scope(&mut self, scope: &str) {
        let current = (*self.open).clone().filter(|key| key.rsplit_once('#').is_some_and(|(s, _)| s == scope));
        let key = current.unwrap_or_else(|| format!("{scope}#0"));
        if self.designs.chat.as_deref() != Some(key.as_str()) {
            self.designs_reset(Some(key));
        }
        open(self);
    }

    /// The palette's Designs: the page, or back to the Chat when it is open.
    pub fn designs_page_toggle(&mut self) {
        if self.designs_page_open() {
            self.designs_page_close();
        } else {
            if self.designs.chat != *self.open {
                let open = (*self.open).clone();
                self.designs_reset(open);
                self.designs_load();
            }
            open(self);
        }
    }

    /// Reads the design system and the Chats' designs (`useDesignSystem`, `useDesignChats`).
    pub fn designs_home_load(&mut self) {
        let Some((computer, project)) = computer(self) else { return };
        let args = json!([{ "projectPath": project }]);
        self.settings_request("designs/home/system", &computer, "design-system:read", args.clone(), |s, answer| {
            s.designs.home.system = Some(answer.map_err(|e| e.to_string()));
        });
        self.settings_request("designs/home/chats", &computer, "design-library:chats", args.clone(), |s, answer| {
            s.designs.home.chats = Some(answer.map(|v| ChatDesigns::list(&v)).map_err(|e| e.to_string()));
            s.designs_home_thumbs();
        });
        self.settings_request("designs/library", &computer, "design-library:list", args, |s, answer| {
            if let Ok(value) = answer {
                s.designs.library = LibraryPage::list(&value);
                s.designs_fetch();
            }
        });
    }

    fn designs_home_thumbs(&mut self) {
        let Some((computer, _)) = computer(self) else { return };
        let Some(Ok(chats)) = &self.designs.home.chats else { return };
        let wanted: Vec<(String, String, u64)> = chats
            .iter()
            .flat_map(|c| c.designs.iter().filter(|d| !d.interactive).map(|d| (c.chat_id.clone(), d.id.clone(), d.version)))
            .filter(|(c, d, _)| !self.designs.home.thumbs.contains_key(&(c.clone(), d.clone())))
            .collect();
        for (chat, id, version) in wanted {
            let args = json!([{ "chatId": chat, "id": id, "version": version }]);
            self.settings_request(format!("designs/home/thumb/{chat}/{id}"), &computer, "artifact:get", args, move |s, answer| {
                let shown =
                    answer.map_err(|e| e.to_string()).and_then(|v| Shown::read(v).ok_or_else(|| "That design didn't load.".to_owned()));
                s.designs.home.thumbs.insert((chat, id), shown);
            });
        }
    }

    /// A rail row: the section, and for the library the page it shows, with `focus` fitted.
    pub fn designs_home_show(&mut self, section: Section, page: Option<Page>, focus: Option<String>) {
        self.designs.home.section = section;
        if let Some(page) = page {
            self.designs_page(page);
            self.designs.focus = focus;
            self.designs.view = None;
            self.designs_fetch();
        }
    }

    /// Chats' Add to library: the design onto the page `name` (`design-library:add`).
    pub fn designs_home_add(&mut self, chat: &str, id: &str, name: &str) {
        let Some((computer, project)) = computer(self) else { return };
        let args = json!([{ "projectPath": project, "chatId": chat, "designId": id, "page": name }]);
        self.settings_request(format!("designs/home/add/{chat}/{id}"), &computer, "design-library:add", args, |s, answer| match answer {
            Ok(_) => s.designs_home_load(),
            Err(error) => s.designs.error = Some(error.to_string()),
        });
    }

    /// Chats' Open Chat: back to the Chat `chat_id` (a daemon id), its row's key on this computer.
    pub fn designs_home_open_chat(&mut self, chat_id: &str) {
        let key = self.sidebar.data.scopes.iter().find_map(|scope| {
            let scope_key = scope.project.scope();
            scope
                .state
                .sessions
                .values()
                .map(|chat| scope_key.chat_key(chat.id))
                .find(|key| chat_of(key).is_some_and(|(id, _)| id == chat_id))
        });
        self.designs_page_close();
        if let Some(key) = key {
            self.open_chat(&key);
        }
    }
}

/// The project's name the title bar says: its folder's.
fn project_name(path: &str) -> &str {
    path.trim_end_matches('/').rsplit('/').next().unwrap_or(path)
}

/// `RailRow`: a section or a library page, its count at the end.
fn rail_row(look: Look, key: String, label: &str, count: Option<usize>, active: bool, press: impl Fn(&mut State) + 'static) -> El {
    let t = look.t;
    let e = row().key(key).role("button").label(label.to_owned());
    let e = if active { e.current(rune::Current::True) } else { e };
    e.mx(8.0)
        .h(32.0)
        .px(8.0)
        .gap(8.0)
        .items_center()
        .radius(RADIUS_CONTROL)
        .fill(if active { t.hover2 } else { rune::Color::TRANSPARENT })
        .hover(if active { t.hover2 } else { t.hover })
        .on_press(press)
        .child(
            text(label.to_owned())
                .font(look.ui(weight(TEXT_13, MEDIUM)))
                .color(if active { t.ink } else { t.ink2 })
                .truncate()
                .grow(1.0)
                .min_w(0.0),
        )
        .children(count.map(|n| text(n.to_string()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3)))
}

/// `RailHeading`.
fn rail_heading(look: Look, words: &str) -> El {
    row()
        .mx(8.0)
        .mt(12.0)
        .mb(2.0)
        .h(24.0)
        .px(8.0)
        .items_center()
        .child(text(words.to_owned()).font(look.ui(weight(TEXT_12, MEDIUM))).color(look.t.ink3).role("heading").level(2))
}

fn rail(s: &State, look: Look) -> El {
    let t = look.t;
    let d = &s.designs;
    let section = d.home.section;
    let mut list = col().w_full().pt(12.0).pb(16.0).child(rail_row(
        look,
        "designs/home/system".into(),
        "Design system",
        None,
        section == Section::System,
        |s| s.designs_home_show(Section::System, None, None),
    ));
    list = list.child(rail_heading(look, "Library")).child(rail_row(
        look,
        "designs/home/page/all".into(),
        "All designs",
        Some(d.library.iter().map(|p| p.designs.len()).sum()),
        section == Section::Library && d.page == Page::LibraryAll,
        |s| s.designs_home_show(Section::Library, Some(Page::LibraryAll), None),
    ));
    for page in &d.library {
        let id = page.id.clone();
        let active = section == Section::Library && d.page == Page::Library(id.clone());
        list = list.child(rail_row(look, format!("designs/home/page/{id}"), &page.name, Some(page.designs.len()), active, move |s| {
            s.designs_home_show(Section::Library, Some(Page::Library(id.clone())), None)
        }));
    }
    let now = crate::data::review::pr::now_ms();
    let recent = recent(&d.library, RECENT);
    if !recent.is_empty() {
        list = list.child(rail_heading(look, "Recent edits"));
        for (design, page) in recent {
            let target = match &d.page {
                Page::Library(current) if *current != page.id => Page::Library(page.id.clone()),
                Page::Library(current) => Page::Library(current.clone()),
                _ => Page::LibraryAll,
            };
            let id = design.id.clone();
            let line = recent_line(design, now);
            list = list.child(
                col()
                    .key(format!("designs/home/recent/{id}"))
                    .role("button")
                    .label(format!("Show {}. {} · {line}", design.title, page.name))
                    .mx(8.0)
                    .px(8.0)
                    .py(6.0)
                    .gap(2.0)
                    .radius(RADIUS_CONTROL)
                    .hover(t.hover)
                    .on_press(move |s: &mut State| s.designs_home_show(Section::Library, Some(target.clone()), Some(id.clone())))
                    .child(text(design.title.clone()).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink).truncate())
                    .child(text(line).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).truncate()),
            );
        }
    }
    list = list.child(rail_heading(look, "Chats")).child(rail_row(
        look,
        "designs/home/chats".into(),
        "All Chats",
        None,
        section == Section::Chats,
        |s| s.designs_home_show(Section::Chats, None, None),
    ));
    col()
        .key("designs/home/rail")
        .role("navigation")
        .label("Design system, library pages and Chats")
        .w(RAIL)
        .h_full()
        .border_sides([0.0, 1.0, 0.0, 0.0], t.line)
        .child(scroll_area(look, "designs/home/rail-scroll", list, 0.0).w_full().grow(1.0))
}

fn library(s: &State, look: Look, layer: &mut Layer) -> El {
    if s.designs.library.is_empty() {
        let body = "Add one from a design's \u{22ef} menu in a Chat's Artifact panel or from Chats here, or ask an agent to add it. Every Chat in this Project can then open it.";
        return col().key("designs/home/library-empty").grow(1.0).h_full().center().child(empty_state(
            look,
            "designs/home/empty",
            Some(&icons::LIBRARY),
            "No designs in this Project's library yet",
            Some(body),
        ));
    }
    col().key("designs/home/board").grow(1.0).min_w(0.0).h_full().child(super::canvas::canvas(s, look, layer))
}

/// The page: the title over the rail and the section it picks.
pub fn view(s: &State, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let name = s.designs.library_page.as_deref().map(project_name).unwrap_or_default();
    let title = format!("{name} \u{b7} {TITLE}");
    let body = match s.designs.home.section {
        Section::System => home::system(s, look),
        Section::Library => library(s, look, layer),
        Section::Chats => home::chats(s, look, layer),
    };
    col()
        .key("designs/home")
        .role("region")
        .label(title.clone())
        .w_full()
        .h_full()
        .child(
            row()
                .key("designs/home/top-bar")
                .h(TOP_BAR)
                .px(12.0)
                .items_center()
                .child(text(title).key("designs/home/title").font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).truncate()),
        )
        .child(row().w_full().grow(1.0).min_h(0.0).child(rail(s, look)).child(body))
}
