//! The Connectors page: its title and Add connector, the Connectors / MCP servers switch, and the list of
//! connectors with what needs you, what moved here and what can.

use rune::{El, Tx, col, el, row, text};

use super::copy::*;
use super::fields::{chip, connector_tile, status, tile};
use super::{Connector, Model, Tab, catalog, tab};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::settings::browser::parts::inline_error;
use crate::settings::rows::{lit, page_title, row_key};
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CHIP};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::choice::{SegmentSize, segmented};
use crate::ui::overlay::Layer;

fn card(look: Look, rows: Vec<El>) -> El {
    let t = look.t;
    let mut c = col().w_full().radius(RADIUS_CARD).border(1.0, t.line).fill(t.surface).clip_rounded(RADIUS_CARD);
    for (i, r) in rows.into_iter().enumerate() {
        if i > 0 {
            c = c.child(el().h(1.0).w_full().fill(t.line));
        }
        c = c.child(r);
    }
    c
}

fn label(look: Look, words: &str) -> El {
    text(words).font(look.ui(weight(TEXT_12, MEDIUM))).color(look.t.ink3).px(4.0)
}

fn connector_row(look: Look, model: &Model, c: &Connector) -> El {
    let t = look.t;
    let id = c.id.clone();
    let name = row()
        .gap(8.0)
        .center_y()
        .min_w(0.0)
        .child(text(&c.name).font(look.ui(weight(TEXT_13, SEMIBOLD))).color(t.ink).truncate())
        .children(c.built_in().then(|| chip(look, BUILT_IN, false)));
    row()
        .key(format!("settings/connectors/row/{}", c.id))
        .role("button")
        .label(c.name.as_str())
        .expanded(model.open.as_deref() == Some(c.id.as_str()))
        .focusable(true)
        .no_window_drag()
        .w_full()
        .min_h(60.0)
        .px(16.0)
        .py(12.0)
        .gap(12.0)
        .center_y()
        .hover(t.hover)
        .on_press(move |s: &mut State| s.connectors_open(&id))
        .child(connector_tile(look, c, c.state == "needs-sign-in", false))
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .gap(2.0)
                .child(name)
                .child(text(catalog::subtitle(c)).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).truncate()),
        )
        .child(
            row()
                .w(128.0)
                .justify_end()
                .child(text(catalog::reach(c, &model.accounts)).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).truncate()),
        )
        .child(row().w(144.0).justify_end().child(status(look, c)))
        .child(icons::glyph(&icons::ARROW_RIGHT_01, IconSize::S16, t.ink4))
}

fn needs_you_banner(look: Look, list: &[Connector]) -> Option<El> {
    let t = look.t;
    let waiting: Vec<&Connector> = list.iter().filter(|c| c.needs_you()).collect();
    let first = waiting.first()?;
    let id = first.id.clone();
    Some(
        row()
            .key("settings/connectors/needs-you")
            .w_full()
            .radius(RADIUS_CARD)
            .fill(t.orange_tint)
            .py(10.0)
            .pl(16.0)
            .pr(12.0)
            .gap(12.0)
            .center_y()
            .child(icons::glyph(&icons::KEY_01, IconSize::S16, t.orange_ink))
            .child(
                text(needs_you(&first.name, first.state == "needs-app", waiting.len() - 1))
                    .font(look.ui(weight(TEXT_13, REGULAR)))
                    .color(t.orange_ink)
                    .grow(1.0)
                    .min_w(0.0)
                    .wrap(),
            )
            .child(
                Button::new("settings/connectors/review", "Review")
                    .variant(Variant::Secondary)
                    .size(Size::Sm)
                    .on_press(move |s: &mut State, _: &mut Tx| s.connectors_open(&id))
                    .build(look),
            ),
    )
}

fn move_section(look: Look, model: &Model) -> Option<El> {
    let t = look.t;
    (!model.movable.is_empty()).then(|| {
        let rows = model
            .movable
            .iter()
            .map(|m| {
                let name = m.name.clone();
                let probe = Connector { url: m.url.clone(), ..Connector::default() };
                let mark = catalog::preset_of(&probe).filter(|p| p.icon).and_then(|p| catalog::icon(&p.id));
                row()
                    .key(format!("settings/connectors/movable/{}", m.name))
                    .w_full()
                    .min_h(60.0)
                    .px(16.0)
                    .py(12.0)
                    .gap(12.0)
                    .center_y()
                    .child(tile(look, mark, "", if m.url.is_empty() { Some(&icons::COMMAND_LINE) } else { None }, false, false))
                    .child(
                        col()
                            .grow(1.0)
                            .min_w(0.0)
                            .gap(2.0)
                            .child(text(&m.name).font(look.ui(weight(TEXT_13, SEMIBOLD))).color(t.ink).truncate())
                            .child(text(MOVE_HINT).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).truncate()),
                    )
                    .child(
                        Button::new(format!("settings/connectors/move/{}", m.name), "Move")
                            .variant(Variant::Secondary)
                            .on_press(move |s: &mut State, _: &mut Tx| s.connectors_move(&name))
                            .build(look),
                    )
            })
            .collect();
        col().w_full().gap(8.0).child(label(look, &format!("Move to Connectors · {}", model.movable.len()))).child(card(look, rows))
    })
}

fn empty(look: Look) -> El {
    let t = look.t;
    col()
        .key("settings/connectors/empty")
        .w_full()
        .px(24.0)
        .py(24.0)
        .gap(4.0)
        .center()
        .radius(RADIUS_CARD)
        .border(1.0, t.line)
        .fill(t.surface)
        .child(text(EMPTY_TITLE).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
        .child(text(EMPTY_BODY).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).align(rune::Align::Center).wrap())
}

/// The Connectors / MCP servers switch.
pub fn tabs(look: Look, s: &State) -> El {
    let selected = usize::from(tab(s) == Tab::Mcp);
    let lit_mcp = lit(s, TAB_MCP);
    let switch = segmented(
        look,
        "settings/connectors/view",
        "Show",
        &[TAB_CONNECTORS, TAB_MCP],
        selected,
        SegmentSize::Small,
        |s: &mut State, i, _| {
            s.connectors_tab(if i == 1 { Tab::Mcp } else { Tab::Connectors });
        },
    );
    let mut holder = row().key(row_key(TAB_MCP)).mt(16.0).radius(RADIUS_CHIP).child(switch);
    if lit_mcp {
        holder = holder.fill(look.t.hover2);
    }
    holder
}

fn connectors_list(look: Look, s: &State) -> El {
    let t = look.t;
    let model = &s.settings.pages.connectors;
    let computer = s.settings_this_mac();
    let add = Button::new("settings/connectors/add", ADD)
        .icon(&icons::PLUS_SIGN)
        .on_press(|s: &mut State, _: &mut Tx| s.connectors_add(None))
        .build(look);
    let head =
        row().w_full().justify_between().center_y().gap(16.0).child(page_title(look, TITLE)).child(
            row().key(row_key(ADD)).radius(RADIUS_CHIP).fill(if lit(s, ADD) { t.hover2 } else { rune::Color::TRANSPARENT }).child(add),
        );
    let mut body = col().w_full().mt(24.0).gap(24.0);
    if let Some(e) = &model.error {
        body = body.child(inline_error(look, e, 13.0));
    }
    if !model.moved.is_empty() {
        body = body.child(
            row()
                .key("settings/connectors/moved")
                .w_full()
                .radius(RADIUS_CARD)
                .border(1.0, t.line)
                .fill(t.surface)
                .px(16.0)
                .py(12.0)
                .gap(12.0)
                .child(
                    text(catalog::moved_note(&model.moved))
                        .font(look.ui(weight(TEXT_13, REGULAR)))
                        .color(t.ink2)
                        .grow(1.0)
                        .min_w(0.0)
                        .wrap(),
                )
                .child(
                    Button::new("settings/connectors/got-it", GOT_IT)
                        .variant(Variant::Secondary)
                        .on_press(|s: &mut State, _: &mut Tx| s.connectors_dismiss_moved())
                        .build(look),
                ),
        );
    }
    if let Some(list) = &model.connectors {
        body = body.children(needs_you_banner(look, list));
        body = body.child(if list.is_empty() {
            empty(look)
        } else {
            col()
                .w_full()
                .gap(8.0)
                .child(label(look, &format!("Connected · {}", list.len())))
                .child(card(look, list.iter().map(|c| connector_row(look, model, c)).collect()))
        });
    }
    let browse = row()
        .key("settings/connectors/browse")
        .role("button")
        .label(browse(catalog::presets().len()))
        .focusable(true)
        .no_window_drag()
        .w_full()
        .h(44.0)
        .gap(8.0)
        .center()
        .radius(RADIUS_CARD)
        .border(1.0, t.line_strong)
        .hover(t.hover)
        .on_press(|s: &mut State| s.connectors_add(None))
        .child(icons::glyph(&icons::PLUS_SIGN, IconSize::S14, t.ink2))
        .child(text(browse(catalog::presets().len())).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink2));
    body = body.child(browse).children(move_section(look, model));
    col()
        .key("settings/connectors")
        .w_full()
        .child(head)
        .child(tabs(look, s))
        .child(text(hint_with(&computer)).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).mt(20.0).w_full().wrap())
        .child(body)
}

pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    let page = match tab(s) {
        Tab::Connectors => connectors_list(look, s),
        Tab::Mcp => col()
            .w_full()
            .child(page_title(look, TITLE))
            .child(tabs(look, s))
            .child(super::mcp::view(look, s))
            .child(super::local::view(look, s)),
    };
    super::drawer::draw(look, s, layer);
    super::sheet::draw(look, s, layer);
    super::sheet::draw_edit(look, s, layer);
    page
}
