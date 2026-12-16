//! The design document and its layout, ported from `packages/shared/src/design*.mjs` as pure logic (WP-36).
//!
//! - `document.rs`: the document and its layers read from JSON, the kit resolved (`resolveDesignKit`), tokens.
//! - `color.rs`: CSS colours (`designPaint`).
//! - `text.rs`: line breaking from measured advances (`designTextLayout`), font kind and drawn weight.
//! - `layout.rs`: free, horizontal and vertical layout with fixed, hug and fill sizes (`designLayout`), and the
//!   hit test (`designNodeAt`).
//!
//! `data.json` (advance tables, decompositions, colour names) and `vectors.json` (the TS run on `cases.json` and
//! the fixture designs) are copied from `experiments/rust-gpui/src/logic/design_layout/`, where `generate.mjs` writes
//! them from the GPUI crate's fixture designs; `tests.rs` checks this port against the vectors.

pub mod color;
pub mod data;
pub mod document;
pub mod layout;
pub mod text;

#[cfg(test)]
mod tests;

pub use color::{DESIGN_INK, DESIGN_PLACEHOLDER, Paint, paint};
pub use document::{Align, DesignDocument, DesignKit, DesignNode, Justify, LayoutMode, NodeType, SizeMode, TextAlign};
pub use layout::{Bounds, Layout, layout, node_at};
pub use text::{TextLayout, drawn_weight, text_layout, uses_inter};

/// `Math.round(value * 1000) / 1000`: thousandths, halves rounded up as JavaScript does (Rust rounds them away from
/// zero).
pub fn js_round(value: f64) -> f64 {
    let scaled = value * 1000.0;
    let floor = scaled.floor();
    (if scaled - floor >= 0.5 { floor + 1.0 } else { floor }) / 1000.0
}

/// `designDefaultFill`: what a layer paints when it names no fill. Frames, and images with a source, stay clear.
pub fn default_fill(node: &DesignNode) -> &'static str {
    match node.kind {
        NodeType::Text | NodeType::Icon => DESIGN_INK,
        NodeType::Frame => "transparent",
        NodeType::Image if node.src.is_some() => "transparent",
        _ => DESIGN_PLACEHOLDER,
    }
}

/// `visibleDesignTextLines`: the lines a text box shows, keeping a partly visible last line and the overhang of a
/// short line height.
pub fn visible_lines<'a>(node: &DesignNode, bounds: &Bounds, text: &'a TextLayout) -> &'a [String] {
    let height = (bounds.height - 2.0 * node.border()).max(0.0);
    if height == 0.0 {
        return &[];
    }
    let overhang = ((node.font_size() - text.line_height) / 2.0).max(0.0);
    let count = ((height + overhang) / text.line_height).ceil() as usize;
    &text.lines[..count.min(text.lines.len())]
}
