//! The Designs page's Design system and Chats sections (`DesignSystemPanel`, `DesignChatsPanel`).

use rune::{El, col, el, row, text};
use serde_json::Value;

use super::model::Summary;
use super::page::{ChatDesigns, filter_chats, pages_by_source};
use super::render;
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::routines::list::empty_state;
use crate::settings::projects::general::ago;
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CARD;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::field::{FieldLook, FieldSize, field};
use crate::ui::overlay::menu::{icon_action, menu};
use crate::ui::overlay::{Layer, Spot};
use crate::ui::scroll::scroll_area;

/// `DESIGNS_COPY`'s words for these sections.
pub const NO_SYSTEM_TITLE: &str = "No design system yet";
const NO_SYSTEM_BODY: &str = "Ask an agent in a Chat to create one from this Project's code, its DESIGN.md or a design system you name. Every screen then follows it.";
const SYSTEM_FAILED: &str = "Couldn't load the design system.";
const FROZEN_TITLE: &str = "This Link's screens are frozen.";
const FROZEN_BODY: &str = "Its design system Project left the Link.";
pub const NO_CHATS_TITLE: &str = "No designs in this Project's Chats yet";
const NO_CHATS_BODY: &str = "Designs an agent draws in any Chat show here.";
const THUMB: f32 = 144.0;

fn centred(key: &str, child: El) -> El {
    col().key(key).grow(1.0).min_w(0.0).h_full().center().px(24.0).child(child)
}

fn retry(look: Look, key: &str) -> El {
    Button::new(key, "Try again").variant(Variant::Secondary).on_press(|s: &mut State, _| s.designs_home_load()).build(look)
}

fn loading(look: Look, key: &str, label: &str, height: f32) -> El {
    el().key(key)
        .role("status")
        .label(label.to_owned())
        .mx(24.0)
        .my(24.0)
        .h(height)
        .max_w(720.0)
        .grow(1.0)
        .radius(RADIUS_CARD)
        .fill(look.t.hover)
}

/// `designDecisionSummary` and `designDecisionLine` ("v7 · 2 h ago").
pub fn decision_words(entry: &Value, now: i64) -> (String, Option<String>, String) {
    let decision = entry.get("decision").filter(|d| !d.is_null());
    let summary = decision.and_then(|d| d.get("summary")).and_then(Value::as_str).unwrap_or("No decision recorded").to_owned();
    let reason = decision.and_then(|d| d.get("reason")).and_then(Value::as_str).filter(|r| !r.is_empty()).map(str::to_owned);
    let version = entry.get("version").and_then(Value::as_u64).unwrap_or(0);
    let saved = entry.get("savedAt").and_then(Value::as_i64).map(|at| ago(at, now));
    let line = std::iter::once(format!("v{version}")).chain(saved).collect::<Vec<_>>().join(" \u{b7} ");
    (summary, reason, line)
}

fn decisions(look: Look, view: &Value) -> El {
    let t = look.t;
    let now = crate::data::review::pr::now_ms();
    let history = view.get("history").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut list = col().w_full().px(16.0).pb(16.0);
    let last = history.len().saturating_sub(1);
    for (index, entry) in history.iter().enumerate() {
        let (summary, reason, line) = decision_words(entry, now);
        let recorded = entry.get("decision").is_some_and(|d| !d.is_null());
        let mut item = col()
            .key(format!("designs/home/decision/{index}"))
            .py(10.0)
            .child(text(summary).font(look.ui(weight(TEXT_13, MEDIUM))).color(if recorded { t.ink } else { t.ink3 }).wrap())
            .children(reason.map(|r| text(r).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).wrap().mt(2.0)))
            .child(text(line).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3).mt(4.0));
        if index < last {
            item = item.border_sides([0.0, 0.0, 1.0, 0.0], t.line);
        }
        list = list.child(item);
    }
    col()
        .key("designs/home/decisions")
        .role("complementary")
        .label("Decisions")
        .w(288.0)
        .h_full()
        .border_sides([0.0, 0.0, 0.0, 1.0], t.line)
        .child(
            row()
                .h(40.0)
                .px(16.0)
                .items_center()
                .child(text("Decisions").font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink3).role("heading").level(2)),
        )
        .child(scroll_area(look, "designs/home/decisions-scroll", list, 0.0).w_full().grow(1.0))
}

fn board(look: Look, view: &Value) -> El {
    let t = look.t;
    let kit = view.get("kit").cloned().unwrap_or(Value::Null);
    let title = kit.get("title").and_then(Value::as_str).unwrap_or("Design system");
    let version = kit.get("version").and_then(Value::as_u64).unwrap_or(1);
    let boards = view.get("boards").and_then(Value::as_array).map_or(0, Vec::len);
    let mut column = col().key("designs/home/system-board").w_full().padding(24.0).gap(16.0);
    if let Some(owner) = view.get("owner").and_then(|o| o.get("name").or(Some(o))).and_then(Value::as_str) {
        column = column.child(text(format!("From {owner}")).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3));
    }
    column.child(
        col()
            .w_full()
            .max_w(720.0)
            .h(240.0)
            .radius(RADIUS_CARD)
            .fill(t.hover)
            .border(1.0, t.line)
            .center()
            .gap(4.0)
            .child(icons::glyph(&icons::PAINT_BOARD, IconSize::S16, t.ink3))
            .child(text(format!("{title} design system, version {version}")).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).mt(4.0))
            .child(text(format!("{boards} boards")).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3)),
    )
}

/// The Design system section: the kit's board and its decisions, or why there is none.
pub fn system(s: &State, look: Look) -> El {
    let t = look.t;
    match &s.designs.home.system {
        None => loading(look, "designs/home/system-loading", "Loading the design system", 480.0),
        Some(Err(error)) => centred(
            "designs/home/system-failed",
            col()
                .gap(12.0)
                .items_center()
                .child(empty_state(look, "designs/home/system-failed-state", None, SYSTEM_FAILED, Some(error)))
                .child(retry(look, "designs/home/retry")),
        ),
        Some(Ok(view)) => match view.get("state").and_then(Value::as_str) {
            Some("ready") => row()
                .key("designs/home/system")
                .grow(1.0)
                .min_w(0.0)
                .h_full()
                .child(
                    col()
                        .grow(1.0)
                        .min_w(0.0)
                        .child(scroll_area(look, "designs/home/board-scroll", board(look, view), 0.0).w_full().grow(1.0)),
                )
                .child(decisions(look, view)),
            Some("frozen") => col().key("designs/home/system").grow(1.0).min_w(0.0).child(
                row()
                    .key("designs/home/frozen")
                    .role("status")
                    .mx(16.0)
                    .my(16.0)
                    .px(12.0)
                    .py(10.0)
                    .gap(12.0)
                    .items_center()
                    .radius(RADIUS_CARD)
                    .fill(t.orange_tint)
                    .child(icons::glyph(&icons::ALERT_02, IconSize::S16, t.orange))
                    .child(
                        text(format!("{FROZEN_TITLE} {FROZEN_BODY}"))
                            .font(look.ui(weight(TEXT_13, REGULAR)))
                            .color(t.ink)
                            .wrap()
                            .grow(1.0)
                            .min_w(0.0),
                    ),
            ),
            _ => centred(
                "designs/home/system-empty",
                empty_state(look, "designs/home/system-none", Some(&icons::PAINT_BOARD), NO_SYSTEM_TITLE, Some(NO_SYSTEM_BODY)),
            ),
        },
    }
}

fn thumbnail(s: &State, look: Look, chat: &str, design: &Summary) -> El {
    let t = look.t;
    let ratio = design.height / design.width.max(1.0);
    let height = (THUMB * ratio as f32).round().min(240.0);
    let inner = match s.designs.home.thumbs.get(&(chat.to_owned(), design.id.clone())) {
        Some(Ok(shown)) => match (&shown.loaded.document, &shown.layout) {
            (Some(doc), Some(layout)) => {
                let scale = (THUMB / doc.width as f32).min(height / doc.height as f32);
                let left = (THUMB - doc.width as f32 * scale) / 2.0;
                el().absolute(left, 0.0)
                    .w(doc.width as f32)
                    .h(doc.height as f32)
                    .origin(0.0, 0.0)
                    .scale(scale)
                    .child(render::document(doc, layout))
            }
            _ => el(),
        },
        _ if design.interactive => text("Interactive").font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3),
        _ => el(),
    };
    el().w(THUMB).h(height).radius(RADIUS_CARD).fill(t.paper).center().clip_rounded(RADIUS_CARD).child(inner)
}

fn add_menu(s: &State, look: Look, layer: &mut Layer, chat: &str, design: &Summary) -> El {
    let key = format!("designs/home/add/{chat}/{}", design.id);
    let label = format!("Add {} to the library", design.title);
    let access: crate::ui::overlay::Access<State> = |s| &mut s.surfaces;
    let mut names: Vec<String> = s.designs.library.iter().map(|p| p.name.clone()).collect();
    if names.is_empty() {
        names.push("Library".into());
    }
    let (chat, id) = (chat.to_owned(), design.id.clone());
    let trigger = Button::new(format!("{key}-trigger"), "Add to library").variant(Variant::Secondary).size(Size::Xs).build(look);
    menu(
        look,
        Spot::of(&s.surfaces, &key, &label),
        trigger,
        move |mut m| {
            for name in names {
                let (chat, id, page) = (chat.clone(), id.clone(), name.clone());
                m = m
                    .item(icon_action(look, &name, &icons::LIBRARY, access, move |s: &mut State, _| s.designs_home_add(&chat, &id, &page)));
            }
            m.min_width(200.0)
        },
        access,
        layer,
    )
}

fn chat_section(
    s: &State,
    look: Look,
    layer: &mut Layer,
    chat: &ChatDesigns,
    in_library: &std::collections::HashMap<(String, String), String>,
) -> El {
    let t = look.t;
    let id = chat.chat_id.clone();
    let mut designs = row().flex_wrap().gap(16.0);
    for design in &chat.designs {
        let page = in_library.get(&(chat.chat_id.clone(), design.id.clone()));
        let action = match page {
            Some(page) => text(format!("In {page}")).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).mt(4.0),
            None => el().mt(4.0).child(add_menu(s, look, layer, &chat.chat_id, design)),
        };
        designs = designs.child(
            col()
                .key(format!("designs/home/chat/{}/{}", chat.chat_id, design.id))
                .w(THUMB)
                .child(thumbnail(s, look, &chat.chat_id, design))
                .child(text(design.title.clone()).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink).truncate().mt(6.0))
                .child(text(format!("v{}", design.version)).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3))
                .child(action),
        );
    }
    col()
        .key(format!("designs/home/chat/{}", chat.chat_id))
        .role("region")
        .label(chat.title.clone())
        .w_full()
        .gap(10.0)
        .child(
            row()
                .gap(8.0)
                .items_center()
                .child(text(chat.title.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).truncate().grow(1.0).min_w(0.0))
                .child(
                    Button::new(format!("designs/home/chat/{}/open", chat.chat_id), "Open Chat")
                        .variant(Variant::Link)
                        .size(Size::Xs)
                        .on_press(move |s: &mut State, _| s.designs_home_open_chat(&id))
                        .build(look),
                ),
        )
        .child(designs)
}

/// The Chats section: every Chat's designs, each a step from the library.
pub fn chats(s: &State, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let home = &s.designs.home;
    let all = match &home.chats {
        None => return loading(look, "designs/home/chats-loading", "Loading the Chats' designs", 256.0),
        Some(Err(_)) => {
            return centred(
                "designs/home/chats-failed",
                col()
                    .gap(12.0)
                    .items_center()
                    .child(empty_state(look, "designs/home/chats-failed-state", None, "Couldn't load the Chats' designs.", None))
                    .child(retry(look, "designs/home/chats-retry")),
            );
        }
        Some(Ok(all)) if all.is_empty() => {
            return centred(
                "designs/home/chats-empty",
                empty_state(look, "designs/home/chats-none", Some(&icons::BUBBLE_CHAT), NO_CHATS_TITLE, Some(NO_CHATS_BODY)),
            );
        }
        Some(Ok(all)) => all,
    };
    let shown = filter_chats(all, &home.query.text);
    let in_library = pages_by_source(&s.designs.library);
    let search = field(
        look,
        "designs/home/search",
        &home.query,
        FieldSize::Md,
        FieldLook { label: "Search designs", placeholder: "Search designs", invalid: false },
        |s: &mut State| &mut s.designs.home.query,
    )
    .max_w(240.0);
    let mut column = col().key("designs/home/chats").w_full().padding(24.0).gap(24.0).child(search);
    if shown.is_empty() {
        column = column.child(
            text(format!("No designs match \"{}\"", home.query.text.trim()))
                .key("designs/home/no-match")
                .font(look.ui(weight(TEXT_13, REGULAR)))
                .color(t.ink2),
        );
    }
    for chat in shown.iter().filter(|c| !c.archived) {
        column = column.child(chat_section(s, look, layer, chat, &in_library));
    }
    if shown.iter().any(|c| c.archived) {
        column = column.child(text("Archived").font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink3).role("heading").level(2));
    }
    for chat in shown.iter().filter(|c| c.archived) {
        column = column.child(chat_section(s, look, layer, chat, &in_library));
    }
    col().grow(1.0).min_w(0.0).h_full().child(scroll_area(look, "designs/home/chats-scroll", column, 0.0).w_full().grow(1.0))
}
