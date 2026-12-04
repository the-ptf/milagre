//! The canvas's geometry (`ArtifactCanvas`): where each group label and frame sits on the board at a zoom, the view
//! (`translate(x, y) scale(s)`), zooming about a point, fitting every design or one, and the dot grid's pitch.
//!
//! The board is in design points; a frame's header and a group's label keep their screen size at every zoom, so
//! their height on the board is `HEADER / scale` and `GROUP_LABEL / scale`, and the layout depends on the zoom.

use super::model::Row;

pub const GAP: f64 = 80.0;
pub const HEADER: f64 = 32.0;
pub const GROUP_LABEL: f64 = 30.0;
pub const MIN_SCALE: f64 = 0.05;
pub const MAX_SCALE: f64 = 8.0;
pub const FIT_MARGIN: f64 = 24.0;
pub const FIT_BOTTOM: f64 = 56.0;
/// `canvas-pan.ts`: a press that moves less than this is a tap.
pub const TAP_SLOP: f32 = 4.0;
/// The zoom bar's step.
pub const ZOOM_STEP: f64 = 1.25;

/// `translate(x, y) scale(scale)`: board points to the canvas's points.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct View {
    pub x: f64,
    pub y: f64,
    pub scale: f64,
}

impl Default for View {
    fn default() -> View {
        View { x: 40.0, y: 40.0, scale: 0.4 }
    }
}

pub fn clamp(scale: f64) -> f64 {
    scale.clamp(MIN_SCALE, MAX_SCALE)
}

impl View {
    /// Zooms by `factor` about the canvas point `(px, py)`, which stays where it is.
    pub fn zoom_at(self, factor: f64, px: f64, py: f64) -> View {
        let scale = clamp(self.scale * factor);
        View { scale, x: px - (px - self.x) * (scale / self.scale), y: py - (py - self.y) * (scale / self.scale) }
    }

    pub fn to_screen(self, x: f64, y: f64) -> (f64, f64) {
        (self.x + x * self.scale, self.y + y * self.scale)
    }
}

/// `dotStep`: the dot grid's pitch, doubled until the dots are at least 12 points apart.
pub fn dot_step(scale: f64) -> f64 {
    let mut step = 24.0 * scale;
    while step < 12.0 {
        step *= 2.0;
    }
    step
}

/// A box on the board.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// A frame on the board: its whole box (header and body) and the body's.
#[derive(Clone, Debug, PartialEq)]
pub struct Placed {
    pub id: String,
    pub row: usize,
    pub index: usize,
    pub frame: Rect,
    pub body: Rect,
}

/// A group's label and the section it heads.
#[derive(Clone, Debug, PartialEq)]
pub struct Section {
    pub group: Option<String>,
    pub count: usize,
    pub label: Rect,
    pub section: Rect,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Board {
    pub frames: Vec<Placed>,
    /// Empty when no design names a group: the canvas then draws no labels.
    pub sections: Vec<Section>,
    pub width: f64,
}

/// Lays the rows out at `scale`. `size` answers a design's screen size by id.
pub fn layout(rows: &[Row], scale: f64, size: impl Fn(&str) -> (f64, f64)) -> Board {
    let grouped = rows.iter().any(|row| row.group.is_some());
    let header = HEADER / scale;
    let label = GROUP_LABEL / scale;
    let mut board = Board::default();
    let mut y = 0.0;
    for (r, row) in rows.iter().enumerate() {
        let top = y;
        if grouped {
            y += label;
        }
        let mut x = 0.0;
        let mut tallest: f64 = 0.0;
        for (index, design) in row.designs.iter().enumerate() {
            let (w, h) = size(&design.id);
            board.frames.push(Placed {
                id: design.id.clone(),
                row: r,
                index,
                frame: Rect { x, y, w, h: header + h },
                body: Rect { x, y: y + header, w, h },
            });
            tallest = tallest.max(header + h);
            x += w + GAP;
        }
        let width = (x - GAP).max(0.0);
        board.width = board.width.max(width);
        if grouped {
            board.sections.push(Section {
                group: row.group.clone(),
                count: row.designs.len(),
                label: Rect { x: 0.0, y: top, w: width, h: label },
                section: Rect { x: 0.0, y: top, w: width, h: y + tallest - top },
            });
        }
        y += tallest + GAP;
    }
    for section in &mut board.sections {
        section.label.w = board.width;
        section.section.w = section.section.w.max(board.width);
    }
    board
}

fn bounds(rects: impl Iterator<Item = Rect>) -> Option<Rect> {
    let mut out: Option<(f64, f64, f64, f64)> = None;
    for r in rects {
        out = Some(match out {
            None => (r.x, r.y, r.x + r.w, r.y + r.h),
            Some((l, t, rr, b)) => (l.min(r.x), t.min(r.y), rr.max(r.x + r.w), b.max(r.y + r.h)),
        });
    }
    out.map(|(l, t, r, b)| Rect { x: l, y: t, w: r - l, h: b - t })
}

/// `fit`: the view that shows every frame and label (or only `id`'s frame) in a canvas `width` by `height`, at most
/// 100%, with room for the zoom bar below. The header's board height follows the zoom, so it settles in up to four
/// passes, as the desktop's refits do.
pub fn fit(rows: &[Row], id: Option<&str>, width: f64, height: f64, size: impl Fn(&str) -> (f64, f64)) -> Option<View> {
    let mut scale = View::default().scale;
    let mut view = None;
    for _ in 0..4 {
        let board = layout(rows, scale, &size);
        let rects: Vec<Rect> = match id {
            Some(id) => board.frames.iter().filter(|f| f.id == id).map(|f| f.frame).collect(),
            None => board.frames.iter().map(|f| f.frame).chain(board.sections.iter().map(|s| s.section)).collect(),
        };
        let b = bounds(rects.into_iter())?;
        let room = height - FIT_MARGIN - FIT_BOTTOM;
        let next = clamp(((width - FIT_MARGIN * 2.0) / b.w).min(room / b.h).min(1.0));
        view =
            Some(View { scale: next, x: (width - b.w * next) / 2.0 - b.x * next, y: FIT_MARGIN + (room - b.h * next) / 2.0 - b.y * next });
        let settled = (next - scale).abs() <= 0.005;
        scale = next;
        if settled {
            break;
        }
    }
    view
}

/// The frame whose body holds the canvas point `(x, y)`, front first.
pub fn body_at(board: &Board, view: View, x: f64, y: f64) -> Option<&Placed> {
    let (bx, by) = ((x - view.x) / view.scale, (y - view.y) / view.scale);
    board.frames.iter().rev().find(|f| bx >= f.body.x && bx <= f.body.x + f.body.w && by >= f.body.y && by <= f.body.y + f.body.h)
}
