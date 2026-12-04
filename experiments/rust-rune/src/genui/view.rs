//! The generative UI block drawn from Rune elements (`apps/desktop/app/src/components/genui/{components,charts,
//! GenerativeUI}.tsx`).
//!
//! Sizes follow the desktop's classes: text at the Chat size, a `Stack`'s gap `s`/`m`/`l` is 4/8/16, a table,
//! callout and chart sit in `rounded-card` boxes, a chart is at most `max-w-md` (448) wide at the 320 by 140 aspect
//! of its viewBox. A button is off while the reply streams.

use rune::{Color, El, Shape, canvas, col, row, text};
use rune_kit::{Button, ButtonVariant as Look_};

use super::contract::{
    Action, Block, ButtonVariant, CHART_HEIGHT, CHART_PAD_BOTTOM, CHART_PAD_LEFT, CHART_WIDTH, CalloutTone, Direction, Gap, Geometry, Node,
    TextTone,
};
use crate::app::State;
use crate::theme::metrics::RADIUS_CARD;
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_10, TEXT_12, weight};
use crate::theme::{Look, kit};

/// The widest a chart draws (`max-w-md`).
pub const CHART_MAX_WIDTH: f32 = 448.0;
/// The widest a key column of a `KeyValue` grows.
const KEY_MAX_WIDTH: f32 = 260.0;
/// A table column's least width.
const COLUMN_MIN: f32 = 56.0;
/// The progress bar's thickness.
const BAR: f32 = 6.0;
/// How far apart chart labels at least sit, in viewBox units.
const LABEL_SPACING: f32 = 40.0;

/// Where a block is drawn: its key in the transcript and whether the reply is still being written (buttons off).
#[derive(Clone)]
pub struct Surface {
    pub key: String,
    pub streaming: bool,
}

/// The block's root drawn, or an empty column for a block with none yet.
pub fn render(look: Look, block: &Block, surface: &Surface) -> El {
    let Some(root) = &block.root else { return col().key(format!("{}/empty", surface.key)) };
    let mut counter = 0usize;
    node(look, root, surface, &mut counter, "0")
}

fn gap(gap: Gap) -> f32 {
    match gap {
        Gap::S => 4.0,
        Gap::M => 8.0,
        Gap::L => 16.0,
    }
}

fn chat(look: Look, w: f32) -> rune::TextStyle {
    let chat = look.ap.chat();
    rune::TextStyle { weight: w, ..chat }
}

fn words(key: String, body: &str, font: rune::TextStyle, color: Color) -> El {
    text(body.to_string()).key(key).font(font).color(color).wrap().selectable(true)
}

fn node(look: Look, item: &Node, surface: &Surface, counter: &mut usize, path: &str) -> El {
    let t = look.t;
    let key = format!("{}/{path}", surface.key);
    match item {
        Node::Stack { children, direction, gap: g } => {
            let kids: Vec<El> =
                children.iter().enumerate().map(|(ix, child)| node(look, child, surface, counter, &format!("{path}.{ix}"))).collect();
            match direction {
                Direction::Column => col().key(key).w_full().gap(gap(*g)).children(kids),
                Direction::Row => row().key(key).w_full().wrap().items_start().gap(gap(*g)).children(kids),
            }
        }
        Node::Heading { text: body, level } => {
            let size = look.ap.chat().size;
            let (size, w, color) = match level {
                1 => (size + 2.0, SEMIBOLD, t.ink),
                3 => (size, MEDIUM, t.ink2),
                _ => (size + 1.0, SEMIBOLD, t.ink),
            };
            let font = rune::TextStyle { size, line_height: size * 1.35, weight: w, ..look.ap.chat() };
            words(key, body, font, color)
        }
        Node::Text { text: body, tone } => {
            let (w, color) = match tone {
                TextTone::Default => (REGULAR, t.ink),
                TextTone::Muted => (REGULAR, t.ink2),
                TextTone::Strong => (MEDIUM, t.ink),
            };
            words(key, body, chat(look, w), color)
        }
        Node::KeyValue { pairs } => {
            let font = chat(look, REGULAR);
            let widest = pairs.iter().map(|(k, _)| k.chars().count()).max().unwrap_or(0) as f32 * font.size * 0.56;
            col().key(key.clone()).w_full().gap(4.0).children(pairs.iter().enumerate().map(|(ix, (k, v))| {
                row()
                    .w_full()
                    .gap(16.0)
                    .items_start()
                    .child(row().w(widest.clamp(1.0, KEY_MAX_WIDTH)).shrink().child(words(format!("{key}/k{ix}"), k, font, t.ink2)))
                    .child(row().grow(1.0).shrink().child(words(format!("{key}/v{ix}"), v, font, t.ink)))
            }))
        }
        Node::Table { columns, rows } => table(look, key, columns, rows),
        Node::Callout { body, tone, title } => {
            let (border, fill) = match tone {
                CalloutTone::Info => (t.line_strong, t.field),
                CalloutTone::Success => (Color::TRANSPARENT, t.green_tint),
                CalloutTone::Warning => (Color::TRANSPARENT, t.orange_tint),
                CalloutTone::Danger => (Color::TRANSPARENT, t.red_tint),
            };
            let mut card = col().key(key.clone()).w_full().radius(RADIUS_CARD).border(1.0, border).fill(fill).px(12.0).py(8.0).gap(2.0);
            if let Some(title) = title {
                card = card.child(words(format!("{key}/title"), title, chat(look, MEDIUM), t.ink));
            }
            card.child(words(format!("{key}/body"), body, chat(look, REGULAR), t.ink))
        }
        Node::Progress { label, value } => {
            let value = value.clamp(0.0, 1.0) as f32;
            let font = chat(look, REGULAR);
            let head = row()
                .w_full()
                .justify_between()
                .child(text(label.clone()).font(font).color(t.ink2).selectable(true))
                .child(text(format!("{}%", (value * 100.0).round() as i64)).font(font).color(t.ink2).selectable(true));
            let track = row()
                .key(format!("{key}/bar"))
                .w_full()
                .h(BAR)
                .radius(BAR / 2.0)
                .fill(t.line_strong)
                .clip_corners([BAR / 2.0; 4])
                .child(row().w_frac(value).h(BAR).radius(BAR / 2.0).fill(t.ink));
            col().key(key).w_full().gap(4.0).child(head).child(track)
        }
        Node::BarChart { labels, values, title } => chart(look, key, Kind::Bars, labels, values, title.as_deref()),
        Node::LineChart { labels, values, title } => chart(look, key, Kind::Line, labels, values, title.as_deref()),
        Node::Button { label, action, variant } => {
            let ix = *counter;
            *counter += 1;
            button(look, format!("{}/button/{ix}", surface.key), label, action, *variant, surface.streaming)
        }
    }
}

fn table(look: Look, key: String, columns: &[String], rows: &[Vec<String>]) -> El {
    let t = look.t;
    let font = rune::TextStyle { line_height: look.ap.chat().size * 1.5, ..chat(look, REGULAR) };
    let weights: Vec<f32> = (0..columns.len())
        .map(|at| {
            let longest = rows.iter().map(|row| row[at].chars().count()).chain([columns[at].chars().count()]).max().unwrap_or(1);
            (longest as f32 + 2.0).clamp(4.0, 40.0)
        })
        .collect();
    let line = |cells: &[String], ix: usize, header: bool, last: bool| {
        let mut out = row().w_full();
        if !last {
            out = out.border_sides([0.0, 0.0, 1.0, 0.0], t.line);
        }
        out.children(cells.iter().enumerate().map(|(at, cell)| {
            let (f, color) = if header { (rune::TextStyle { weight: MEDIUM, ..font }, t.ink2) } else { (font, t.ink) };
            row()
                .min_w(COLUMN_MIN)
                .grow(weights[at])
                .w(0.0)
                .shrink()
                .px(12.0)
                .py(6.0)
                .child(words(format!("{key}/r{ix}c{at}"), cell, f, color))
        }))
    };
    let last = rows.len();
    let body = col()
        .min_w(COLUMN_MIN * columns.len() as f32)
        .w_full()
        .child(line(columns, 0, true, rows.is_empty()))
        .children(rows.iter().enumerate().map(|(ix, cells)| line(cells, ix + 1, false, ix + 1 == last)));
    col()
        .key(key.clone())
        .w_full()
        .my(4.0)
        .radius(RADIUS_CARD)
        .border(1.0, t.line)
        .fill(t.surface)
        .clip_corners([RADIUS_CARD; 4])
        .child(row().key(format!("{key}/scroll")).w_full().scroll_x().child(body))
}

fn button(look: Look, key: String, label: &str, action: &Action, variant: ButtonVariant, streaming: bool) -> El {
    let messages = action.messages.clone();
    let look_ = match variant {
        ButtonVariant::Primary => Look_::Contrast,
        ButtonVariant::Secondary => Look_::Neutral,
    };
    let built = Button::new(label)
        .variant(look_)
        .disabled(streaming)
        .on_press(move |s: &mut State| s.markdown.sent.extend(messages.iter().cloned()))
        .build(&kit(look));
    row().key(key).child(built)
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    Bars,
    Line,
}

/// `Labels`: only as many labels as fit at about 40 units each; the rest are left out.
pub fn label_stride(slot: f32) -> usize {
    ((LABEL_SPACING / slot).ceil() as usize).max(1)
}

/// A label cut to eight characters with an ellipsis, as the chart's `<text>` is.
pub fn short_label(label: &str) -> String {
    if label.chars().count() > 8 { format!("{}…", label.chars().take(7).collect::<String>()) } else { label.to_string() }
}

/// The plot in viewBox units, without its label band.
fn plot(kind: Kind, values: &[f64], accent: Color) -> Shape {
    let geometry = Geometry::of(values);
    let slot = geometry.slot;
    let zero = geometry.zero();
    let mut shape = Shape::new().view_box(CHART_WIDTH, CHART_HEIGHT - CHART_PAD_BOTTOM);
    let x_of = |index: usize| CHART_PAD_LEFT + slot * index as f32 + slot / 2.0;
    match kind {
        Kind::Bars => {
            for (index, value) in values.iter().enumerate() {
                let y = geometry.y(*value);
                let top = y.min(zero);
                let height = (zero - y).abs().max(1.0);
                let x = CHART_PAD_LEFT + slot * index as f32 + slot * 0.15;
                shape = shape.rounded_rect([x, top, slot * 0.7, height], 2.0, accent);
            }
        }
        Kind::Line => {
            let points: Vec<[f32; 2]> = values.iter().enumerate().map(|(index, value)| [x_of(index), geometry.y(*value)]).collect();
            if points.len() > 1 {
                shape = shape.stroke(points.clone(), 2.0, accent);
            }
            for [x, y] in points {
                shape = shape.rounded_rect([x - 2.5, y - 2.5, 5.0, 5.0], 2.5, accent);
            }
        }
    }
    shape
}

fn chart(look: Look, key: String, kind: Kind, labels: &[String], values: &[f64], title: Option<&str>) -> El {
    let t = look.t;
    let geometry = Geometry::of(values);
    let stride = label_stride(geometry.slot);
    let slot_frac = geometry.slot / CHART_WIDTH;
    let label_font = look.ui(weight(TEXT_10, REGULAR));
    let label_row = row()
        .key(format!("{key}/labels"))
        .w_full()
        .pl(0.0)
        .child(row().w_frac(CHART_PAD_LEFT / CHART_WIDTH))
        .children(labels.iter().take(values.len()).enumerate().map(|(index, label)| {
            let shown = if index % stride == 0 { short_label(label) } else { String::new() };
            row().w_frac(slot_frac).justify_center().child(text(shown).font(label_font).color(t.ink3).truncate())
        }));
    let picture = col()
        .key(format!("{key}/canvas"))
        .w_full()
        .max_w(CHART_MAX_WIDTH)
        .child(canvas(plot(kind, values, t.accent)).w_full().aspect_ratio(CHART_WIDTH / (CHART_HEIGHT - CHART_PAD_BOTTOM)))
        .child(label_row);
    let mut card = col().key(key.clone()).w_full().my(4.0).radius(RADIUS_CARD).border(1.0, t.line).fill(t.surface).padding(12.0).gap(4.0);
    if let Some(title) = title {
        card = card.child(words(format!("{key}/title"), title, look.ui(weight(TEXT_12, MEDIUM)), t.ink2));
    }
    card.child(picture)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_are_cut_and_thinned_as_the_svg_draws_them() {
        assert_eq!(short_label("September"), "Septemb…");
        assert_eq!(short_label("Monday"), "Monday");
        assert_eq!(label_stride(80.0), 1);
        assert_eq!(label_stride(15.0), 3);
    }
}
