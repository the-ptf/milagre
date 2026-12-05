//! Beside Angelo's conversation, every task by column in sections that fold (`OrchestratorSidePanel` and
//! `TaskListSections`), and the header's controls (`OrchestratorHeader`): while the panel shows they span its width,
//! starting at its left edge, with its toggle at the right edge. Whether it shows, its width and which sections are
//! open persist under main's keys, `milagre.orchestrator.sidePanel`, `milagre.panelWidth.orchestratorSide` and
//! `milagre.orchestratorSections`, in `angelo.json` in this app's state folder.

use std::collections::BTreeMap;
use std::path::PathBuf;

use rune::{Cursor, El, Phase, Tx, col, el, row, text};
use serde_json::{Map, Value, json};

use super::tasks::{Card, Column, DONE_PREVIEW, Mark, since_label};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::elevation::{lifted, shadow_card};
use crate::theme::metrics::{RADIUS_CONTROL, RADIUS_WINDOW};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::button::{IconButton, IconSide, Toggle};
use crate::workspace::dock::WidthRule;

pub const SHOWN_KEY: &str = "milagre.orchestrator.sidePanel";
pub const WIDTH_KEY: &str = "milagre.panelWidth.orchestratorSide";
pub const SECTIONS_KEY: &str = "milagre.orchestratorSections";
pub const FILE_NAME: &str = "angelo.json";
/// `PANEL_WIDTHS.orchestratorSide`.
pub const RULE: WidthRule = WidthRule { min: 260.0, default: 300.0, max: 480.0 };
/// The gap right of the panel and under it, and right of the header's controls (`mr-3`, `mb-3`, `paddingRight + 12`).
pub const EDGE: f32 = 12.0;
const HANDLE: f32 = 8.0;

/// The side panel's saved state.
#[derive(Clone, Debug, PartialEq)]
pub struct SidePanel {
    pub shown: bool,
    pub width: f32,
    /// The owner's choices; a section without one is open unless it is Done (`sectionOpen`).
    pub sections: BTreeMap<Column, bool>,
    /// Done shows every row, not the first [`DONE_PREVIEW`].
    pub all_done: bool,
    store: Option<PathBuf>,
}

impl Default for SidePanel {
    fn default() -> Self {
        SidePanel { shown: true, width: RULE.default, sections: BTreeMap::new(), all_done: false, store: None }
    }
}

fn number(value: &Value) -> Option<f32> {
    value.as_f64().or_else(|| value.as_str().and_then(|text| text.parse().ok())).map(|n| n as f32)
}

impl SidePanel {
    /// The panel as `store` saved it, or the defaults; later changes save there.
    pub fn load(store: Option<PathBuf>) -> SidePanel {
        let saved: Map<String, Value> = store
            .as_ref()
            .and_then(|path| std::fs::read(path).ok())
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        let width = saved.get(WIDTH_KEY).and_then(number).filter(|width| width.is_finite() && *width > 0.0);
        let sections = saved
            .get(SECTIONS_KEY)
            .and_then(Value::as_str)
            .and_then(|text| serde_json::from_str::<Map<String, Value>>(text).ok())
            .unwrap_or_default()
            .iter()
            .filter_map(|(id, open)| Some((Column::from_id(id)?, open.as_bool()?)))
            .collect();
        SidePanel {
            shown: saved.get(SHOWN_KEY).and_then(Value::as_str) != Some("0"),
            width: width.map_or(RULE.default, |width| RULE.clamp(width)),
            sections,
            all_done: false,
            store,
        }
    }

    pub fn section_open(&self, column: Column) -> bool {
        self.sections.get(&column).copied().unwrap_or(column != Column::Done)
    }

    fn persist(&self) {
        let Some(path) = &self.store else { return };
        let sections: Map<String, Value> = self.sections.iter().map(|(column, open)| (column.id().to_string(), json!(open))).collect();
        let value = json!({
            SHOWN_KEY: if self.shown { "1" } else { "0" },
            WIDTH_KEY: self.width.to_string(),
            SECTIONS_KEY: Value::Object(sections).to_string(),
        });
        if let Err(error) = crate::platform::write_json(path, &value) {
            eprintln!("angelo side panel: {error}");
        }
    }

    pub fn toggle(&mut self) {
        self.shown = !self.shown;
        self.persist();
    }

    pub fn set_width(&mut self, width: f32) {
        let width = RULE.clamp(width);
        if width != self.width {
            self.width = width;
            self.persist();
        }
    }

    pub fn toggle_section(&mut self, column: Column) {
        let open = !self.section_open(column);
        self.sections.insert(column, open);
        self.persist();
    }
}

/// The header's controls: the side panel's toggle, in a group as wide as the panel while it shows.
pub fn controls(s: &State, look: Look) -> El {
    let shown = s.angelo.side.shown;
    let toggle = IconButton::new(
        "angelo/side-toggle",
        if shown { &icons::PANEL_RIGHT_CLOSE } else { &icons::PANEL_RIGHT_OPEN },
        if shown { "Hide the side panel" } else { "Show the side panel" },
    )
    .size(IconSide::S32)
    .toggle(if shown { Toggle::On } else { Toggle::Off })
    .on_press(|s: &mut State, _: &mut Tx| s.angelo.side.toggle())
    .build(look);
    let group = row().key("angelo/header/controls").gap(8.0).center_y();
    if shown { group.w(s.angelo.side.width).child(el().grow(1.0)).child(toggle) } else { group.child(toggle) }
}

fn mark(look: Look, mark: Mark) -> El {
    let t = look.t;
    let slot = el().w(14.0).h(14.0).center();
    match mark {
        Mark::Spinner => slot.child(crate::workspace::panel::changes::kit::spinner_ring(look, 14.0, t.ink3)),
        Mark::Waiting => slot.child(el().size(8.0, 8.0).radius(4.0).fill(t.orange)),
        Mark::Failed => slot.child(el().size(8.0, 8.0).radius(4.0).fill(t.red)),
        Mark::None => slot,
    }
}

fn task_row(look: Look, card: &Card, now: crate::data::Millis) -> El {
    let t = look.t;
    let needs = card.column == Column::Needs;
    let line = if needs {
        card.detail.clone()
    } else {
        card.project.clone().filter(|name| !name.is_empty()).unwrap_or_else(|| card.detail.clone())
    };
    let mut under = row()
        .gap(6.0)
        .center_y()
        .min_w(0.0)
        .child(text(line).font(look.ui(weight(TEXT_11, REGULAR))).color(if needs { t.orange_ink } else { t.ink3 }).truncate().shrink());
    if let Some(computer) = &card.computer {
        under = under.child(
            row()
                .key(format!("angelo/task/{}/computer", card.id))
                .h(16.0)
                .px(6.0)
                .gap(4.0)
                .center_y()
                .radius(4.0)
                .fill(t.field)
                .child(icons::glyph(&icons::COMPUTER, IconSize::S12, t.ink2))
                .child(text(computer.clone()).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink2)),
        );
    }
    let key = card.key.clone();
    row()
        .key(format!("angelo/task/{}", card.id))
        .role("button")
        .label(card.title.clone())
        .h(48.0)
        .w_full()
        .px(8.0)
        .gap(8.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .hover_fill(t.hover)
        .on_press(move |s: &mut State| {
            if let Some(key) = &key {
                s.open_chat(key);
            }
        })
        .child(mark(look, card.mark))
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .gap(2.0)
                .child(text(card.title.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).truncate())
                .child(under),
        )
        .child(text(since_label(card.created_at, now)).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3))
}

fn section(s: &State, look: Look, column: Column, list: &[&Card]) -> El {
    let t = look.t;
    let side = &s.angelo.side;
    let open = side.section_open(column);
    let header = row()
        .key(format!("angelo/section/{}/header", column.id()))
        .role("button")
        .label(column.name())
        .expanded(open)
        .h(30.0)
        .w_full()
        .px(8.0)
        .gap(6.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .hover_fill(t.hover)
        .on_press(move |s: &mut State| s.angelo.side.toggle_section(column))
        .child(icons::glyph(if open { &icons::ARROW_DOWN_01 } else { &icons::ARROW_RIGHT_01 }, IconSize::S12, t.ink4))
        .child(text(column.name()).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink3))
        .child(text(list.len().to_string()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3));
    let mut body = col().key(format!("angelo/section/{}", column.id())).role("region").label(column.name()).w_full().mt(2.0).child(header);
    if !open {
        return body;
    }
    let shown = if column == Column::Done && !side.all_done { &list[..list.len().min(DONE_PREVIEW)] } else { list };
    let now = s.angelo.now();
    body = body.children(shown.iter().map(|card| task_row(look, card, now)));
    if shown.len() < list.len() {
        body = body.child(
            row()
                .key("angelo/section/done/all")
                .role("button")
                .label(format!("Show all {}", list.len()))
                .h(30.0)
                .w_full()
                .mt(2.0)
                .justify_center()
                .center_y()
                .radius(RADIUS_CONTROL)
                .hover_fill(t.hover)
                .on_press(|s: &mut State| s.angelo.side.all_done = true)
                .child(text(format!("Show all {}", list.len())).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3)),
        );
    }
    body
}

fn edge(width: f32) -> El {
    el().key("angelo/side/resize")
        .absolute(-HANDLE / 2.0, 0.0)
        .w(HANDLE)
        .h_full()
        .cursor(Cursor::ResizeEw)
        .no_window_drag()
        .role("separator")
        .label("Resize the side panel")
        .on_double_press(|s: &mut State| s.angelo.side.set_width(RULE.default))
        .on_drag(move |s: &mut State, drag: &mut rune::Drag, _: &mut Tx| match drag.phase {
            Phase::Down => drag.data = width,
            Phase::Up if drag.cancelled() => s.angelo.side.set_width(drag.data),
            Phase::Move | Phase::Up => s.angelo.side.set_width(drag.data - drag.dx),
        })
}

/// The panel, right of the conversation.
pub fn panel(s: &State, look: Look) -> El {
    let t = look.t;
    let width = s.angelo.side.width;
    let cards = s.angelo_cards();
    let mut list = col().key("angelo/side/list").w_full().px(12.0).pt(8.0).pb(24.0);
    for column in Column::ALL {
        let shown: Vec<&Card> = cards.iter().filter(|card| card.column == column).collect();
        if !shown.is_empty() {
            list = list.child(section(s, look, column, &shown));
        }
    }
    let frame = el().key("angelo/side").role("complementary").label("Tasks").w(width).h_full().fill(t.surface);
    let inner = col()
        .children(crate::workspace::backdrop::panel_grain(look))
        .child(crate::ui::scroll::scroll_area(look, "angelo/side/scroll", list, 0.0).grow(1.0).min_h(0.0).w_full());
    el().mr(EDGE).mb(EDGE).h_full().child(lifted(frame, RADIUS_WINDOW, shadow_card(t), inner).child(edge(width)))
}
