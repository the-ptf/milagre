//! A layer design drawn natively at its own size, as `designMarkup` (`design.mjs`) draws it in the desktop's frames:
//! each layer a box at its laid-out place, nested so a frame clips what it holds, with its fill, its border inside
//! the box, its opacity over everything inside it, its text one line per row as the ported line breaking broke it,
//! its Lucide icon stroked in a centred square, its image covering the box. The canvas scales the whole tree.

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, OnceLock};

use rune::{Color, El, Family, ImageCache, LineCap, Pixels, Shape, SurfaceFit, TextStyle, el, row, text};

use super::glyphs;
use crate::logic::design_layout::{
    Bounds, DESIGN_INK, DESIGN_PLACEHOLDER, DesignDocument, DesignNode, Layout, NodeType, TextAlign, default_fill, drawn_weight, paint,
    text_layout, uses_inter, visible_lines,
};

/// Text smaller than this is not drawn.
const MIN_TEXT: f64 = 1.0;

/// A CSS colour as Rune's, `None` for transparent or a value CSS would drop.
pub fn color(value: &str) -> Option<Color> {
    let p = paint(value)?;
    (p.a > 0.0).then(|| rune::color::hex(&format!("#{:06x}", p.rgb_hex())).map(|c| c.alpha(p.a as f32))).flatten()
}

fn family(node: &DesignNode) -> Family {
    if uses_inter(node.font_family.as_deref()) {
        return Family::Named("Inter");
    }
    let Some(list) = node.font_family.as_deref() else { return Family::Named("Inter") };
    static NAMES: OnceLock<Mutex<HashSet<&'static str>>> = OnceLock::new();
    let mut names = NAMES.get_or_init(Mutex::default).lock().unwrap_or_else(|p| p.into_inner());
    let name = match names.get(list) {
        Some(name) => *name,
        None => {
            let leaked: &'static str = Box::leak(list.to_owned().into_boxed_str());
            names.insert(leaked);
            leaked
        }
    };
    Family::Named(name)
}

/// The image cache and each decoded image by its data's hash.
type Images = (Option<ImageCache>, HashMap<u64, Option<Pixels>>);

thread_local! {
    static IMAGES: RefCell<Images> = RefCell::new((None, HashMap::new()));
}

fn decode_base64(data: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(data.len() * 3 / 4);
    let (mut acc, mut bits) = (0u32, 0u32);
    for c in data.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            b'=' | b'\n' | b'\r' | b' ' => continue,
            _ => return None,
        };
        acc = (acc << 6) | u32::from(v);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
    }
    Some(out)
}

/// A `data:` image decoded once; `None` for any other source or one that doesn't decode.
fn image(src: &str) -> Option<Pixels> {
    let (_, data) = src.strip_prefix("data:")?.split_once(";base64,")?;
    let key = {
        use std::hash::{Hash, Hasher};
        let mut h = std::collections::hash_map::DefaultHasher::new();
        src.hash(&mut h);
        h.finish()
    };
    IMAGES.with(|cell| {
        let mut cell = cell.borrow_mut();
        if let Some(found) = cell.1.get(&key) {
            return found.clone();
        }
        let bytes = decode_base64(data)?;
        let cache = cell.0.get_or_insert_with(|| ImageCache::new(Arc::new(|| {})));
        let loaded = cache.load(bytes);
        let pixels = loaded.wait().ok().map(|_| loaded.pixels().clone());
        cell.1.insert(key, pixels.clone());
        pixels
    })
}

/// The design drawn at its own size, `width` by `height` points.
pub fn document(doc: &DesignDocument, layout: &Layout) -> El {
    let mut children: HashMap<Option<&str>, Vec<(usize, Bounds)>> = HashMap::new();
    for &(index, bounds) in &layout.order {
        children.entry(doc.nodes[index].parent_id.as_deref()).or_default().push((index, bounds));
    }
    let origin = Bounds { x: 0.0, y: 0.0, width: doc.width, height: doc.height };
    let mut screen = el().w(doc.width as f32).h(doc.height as f32).clip_soft(0.0);
    if let Some(fill) = color(doc.color(doc.background.as_deref(), "#ffffff")) {
        screen = screen.fill(fill);
    }
    screen.children(children.get(&None).into_iter().flatten().map(|&(index, bounds)| layer(doc, &children, index, bounds, &origin)))
}

type Children<'a> = HashMap<Option<&'a str>, Vec<(usize, Bounds)>>;

fn layer(doc: &DesignDocument, children: &Children, index: usize, b: Bounds, parent: &Bounds) -> El {
    let node = &doc.nodes[index];
    let (w, h) = (b.width as f32, b.height as f32);
    let mut e = el().absolute((b.x - parent.x) as f32, (b.y - parent.y) as f32).w(w).h(h);
    let radius = node.radius.unwrap_or(0.0) as f32;
    let fill = match node.kind {
        NodeType::Text | NodeType::Icon => None,
        NodeType::Image if node.src.as_deref().and_then(image).is_none() && node.fill.is_none() => color(DESIGN_PLACEHOLDER),
        _ => color(doc.color(node.fill.as_deref(), default_fill(node))),
    };
    let stroke = (node.stroke.is_some() && node.kind != NodeType::Icon)
        .then(|| color(doc.color(node.stroke.as_deref(), "transparent")).map(|c| (node.stroke_width.unwrap_or(1.0) as f32, c)))
        .flatten()
        .filter(|(width, _)| *width > 0.0);
    if node.kind == NodeType::Ellipse {
        let d = format!("M0 {} A{} {} 0 1 0 {} {} A{} {} 0 1 0 0 {} Z", h / 2.0, w / 2.0, h / 2.0, w, h / 2.0, w / 2.0, h / 2.0, h / 2.0);
        let mut shape = Shape::new();
        if let Some(fill) = fill {
            shape = shape.fill_svg(&d, fill);
        }
        if let Some((width, c)) = stroke {
            let (rx, ry) = ((w - width) / 2.0, (h - width) / 2.0);
            let inner = format!(
                "M{} {} A{rx} {ry} 0 1 0 {} {} A{rx} {ry} 0 1 0 {} {} Z",
                width / 2.0,
                h / 2.0,
                w - width / 2.0,
                h / 2.0,
                width / 2.0,
                h / 2.0
            );
            shape = shape.stroke_svg(&inner, width, LineCap::Butt, c);
        }
        e = e.shape(shape.view_box(w.max(1.0), h.max(1.0)));
    } else {
        if radius > 0.0 {
            e = e.radius(radius);
        }
        if let Some(fill) = fill {
            e = e.fill(fill);
        }
        if let Some((width, c)) = stroke {
            e = e.border(width, c);
        }
    }
    if let Some(opacity) = node.opacity.filter(|o| *o < 1.0) {
        e = e.opacity(opacity as f32);
    }
    e = match node.kind {
        NodeType::Text => e.children(text_lines(doc, node, &b)),
        NodeType::Icon => e.children(icon(doc, node, &b)),
        NodeType::Image => match node.src.as_deref().and_then(image) {
            Some(pixels) => e.child(el().w(w).h(h).radius(radius).clip_rounded(radius).pixels_fit(&pixels, SurfaceFit::Fill)),
            None => e,
        },
        _ => e,
    };
    if node.kind == NodeType::Frame {
        e = if radius > 0.0 { e.clip_rounded(radius) } else { e.clip_soft(0.0) };
        e = e.children(
            children.get(&Some(node.id.as_str())).into_iter().flatten().map(|&(child, bounds)| layer(doc, children, child, bounds, &b)),
        );
    }
    e
}

fn text_lines(doc: &DesignDocument, node: &DesignNode, b: &Bounds) -> Option<El> {
    if node.font_size() < MIN_TEXT {
        return None;
    }
    let ink = color(doc.color(node.fill.as_deref(), DESIGN_INK))?;
    let inset = node.border();
    let width = (b.width - 2.0 * inset).max(1.0);
    let laid = text_layout(node, width);
    let lines = visible_lines(node, b, &laid);
    if lines.is_empty() {
        return None;
    }
    let style = TextStyle::new(node.font_size() as f32, drawn_weight(node) as f32).lh(laid.line_height as f32).family(family(node));
    let mut column = el().absolute(inset as f32, inset as f32).w(width as f32);
    for (i, line) in lines.iter().enumerate() {
        let mut r = row().absolute(0.0, (i as f64 * laid.line_height) as f32).w(width as f32).h(laid.line_height as f32);
        r = match node.text_align {
            TextAlign::Left => r,
            TextAlign::Center => r.justify_center(),
            TextAlign::Right => r.justify_end(),
        };
        column = column.child(r.child(text(line.clone()).font(style).color(ink).nowrap()));
    }
    Some(column)
}

fn icon(doc: &DesignDocument, node: &DesignNode, b: &Bounds) -> Option<El> {
    let ink = color(doc.color(node.fill.as_deref(), DESIGN_INK))?;
    let d = glyphs::lucide(node.icon.as_deref()?)?;
    let side = b.width.min(b.height) as f32;
    let weight = node.stroke_width.unwrap_or(2.0) as f32 * side / 24.0;
    let shape = Shape::new().stroke_svg(d, weight, LineCap::Round, ink).view_box(24.0, 24.0);
    Some(el().absolute((b.width as f32 - side) / 2.0, (b.height as f32 - side) / 2.0).size(side, side).shape(shape))
}
