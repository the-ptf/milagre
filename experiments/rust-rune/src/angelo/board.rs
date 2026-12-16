//! Angelo's board (`OrchestratorBoard`): "Tasks" with how many, a Project filter of the Projects that have tasks, and
//! the four columns side by side, each with its cards, or "Nothing here". A Chat's card drags to another column,
//! which moves it there.

use rune::{El, PayloadHoverPhase, Tx, col, el, row, text};
use rune_kit::{Menu, MenuItem};

use super::cards::{self, TaskDrag};
use super::tasks::{Card, Column, Kind};
use crate::app::State;
use crate::theme::Look;
use crate::theme::elevation::{shadow_hairline, with_shadows};
use crate::theme::metrics::RADIUS_CARD;
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_12, TEXT_15, weight};
use crate::ui::chip::{Chip, ChipKind};
use crate::ui::overlay::menu::menu;
use crate::ui::overlay::{Access, Layer, Spot};

const FILTER: &str = "angelo/board/project";

fn filter(s: &State, look: Look, cards: &[Card], layer: &mut Layer) -> El {
    let paths: Vec<&str> = cards.iter().filter_map(|card| card.task.project.as_deref()).collect();
    let mut options: Vec<(Option<String>, String)> = vec![(None, "All Projects".into())];
    options.extend(
        s.angelo.projects.iter().filter(|(path, _)| paths.contains(&path.as_str())).map(|(path, name)| (Some(path.clone()), name.clone())),
    );
    let picked = options.iter().position(|(path, _)| *path == s.angelo.board_project).unwrap_or(0);
    let open = s.surfaces.is_open(FILTER);
    let chip = Chip::new(format!("{FILTER}-value"), options[picked].1.clone()).kind(ChipKind::Field).menu(open);
    let access: Access<State> = |s| &mut s.surfaces;
    let rows = move |mut m: Menu| {
        for (i, (path, name)) in options.into_iter().enumerate() {
            m = m.item(MenuItem::new(name).key(format!("{FILTER}/{i}")).checked(i == picked).on_select_tx(
                move |s: &mut State, _: &mut Tx| {
                    s.surfaces.close();
                    s.angelo.board_project = path.clone();
                },
            ));
        }
        m.min_width(240.0)
    };
    menu(look, Spot::of(&s.surfaces, FILTER, "Project"), chip.build(look), rows, access, layer)
}

fn column(s: &State, look: Look, column: Column, list: &[&Card], layer: &mut Layer) -> El {
    let t = look.t;
    let mut header = row().h(28.0).px(4.0).pb(4.0).gap(8.0).center_y();
    if column == Column::Needs {
        header = header.child(el().size(8.0, 8.0).radius(4.0).fill(t.orange));
    }
    header = header
        .child(text(column.name()).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2))
        .child(text(list.len().to_string()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3));
    let mut cards_col = col().key(format!("angelo/board/{}/cards", column.id())).w_full().gap(8.0);
    for card in list {
        cards_col = cards_col.child(cards::card(s, look, card, layer));
    }
    if list.is_empty() {
        cards_col = cards_col.child(
            text("Nothing here").font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).w_full().align(rune::Align::Center).px(8.0).py(16.0),
        );
    }
    let over = s.angelo.board_over == Some(column);
    let body = col()
        .key(format!("angelo/board/{}", column.id()))
        .role("region")
        .label(column.name())
        .grow(1.0)
        .w(0.0)
        .min_w(0.0)
        .h_full()
        .padding(8.0)
        .radius(RADIUS_CARD)
        .fill(t.canvas)
        .child(header)
        .child(crate::ui::scroll::scroll_area(look, &format!("angelo/board/{}/scroll", column.id()), cards_col, 0.0).grow(1.0).min_h(0.0))
        .accepts_payload(|_: &State, payload: &rune::DragPayload| payload.downcast_ref::<TaskDrag>().is_some())
        .on_payload_hover(move |s: &mut State, hover: &rune::PayloadHover, tx: &mut Tx| {
            let next = if hover.phase() == PayloadHoverPhase::Leave {
                s.angelo.board_over.filter(|current| *current != column)
            } else {
                Some(column)
            };
            if next == s.angelo.board_over {
                tx.live_only();
            }
            s.angelo.board_over = next;
        })
        .on_payload_drop_as::<State, TaskDrag>(move |s: &mut State, drag: &TaskDrag, _, _| {
            s.angelo.board_over = None;
            s.angelo_drop(&drag.id, column);
        });
    let body = if over { body.border(2.0, t.accent) } else { body };
    with_shadows(body, shadow_hairline(t))
}

pub fn view(s: &State, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let cards = s.angelo_all_cards();
    let shown: Vec<&Card> =
        cards.iter().filter(|card| s.angelo.board_project.as_ref().is_none_or(|path| card.task.project.as_ref() == Some(path))).collect();
    let header = row()
        .key("angelo/board/header")
        .h(40.0)
        .px(24.0)
        .gap(8.0)
        .center_y()
        .child(text("Tasks").font(look.ui(weight(TEXT_15, SEMIBOLD))).color(t.ink).role("heading").level(2))
        .child(text(shown.len().to_string()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3))
        .child(el().grow(1.0))
        .child(filter(s, look, &cards, layer));
    let mut grid = row().key("angelo/board/columns").w_full().grow(1.0).min_h(0.0).gap(12.0).px(24.0).pb(16.0);
    for id in Column::ALL {
        let list: Vec<&Card> = shown.iter().copied().filter(|card| card.column == id).collect();
        grid = grid.child(column(s, look, id, &list, layer));
    }
    col().key("angelo/board").role("region").label("Tasks").w_full().grow(1.0).min_h(0.0).child(header).child(grid)
}

impl State {
    /// A card dropped on a column (`onDrop`): a Chat's task moves there; one still deciding or asking stays.
    pub fn angelo_drop(&mut self, id: &str, column: Column) {
        let card = self.angelo_all_cards().into_iter().find(|card| card.id == id);
        if let Some(card) = card.filter(|card| card.kind == Kind::Chat && card.column != column) {
            self.angelo_move(&card.id, column);
        }
    }
}
