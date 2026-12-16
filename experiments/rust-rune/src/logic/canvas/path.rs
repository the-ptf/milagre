//! A Link's line: xyflow's `getSmoothStepPath` (right angles 20 points out of each handle, corners rounded to 10),
//! flattened to points for a stroke, with its label point; the dashes an active Link flows along; and the hit tests
//! for a press on a line.

use super::layout::Side;

pub const OFFSET: f32 = 20.0;
pub const RADIUS: f32 = 10.0;
/// How far from a line a press still selects it (xyflow's `interactionWidth` 20).
pub const LINE_HIT: f32 = 10.0;
/// How near a handle a dropped connection snaps to it (xyflow's `connectionRadius`).
pub const SNAP: f32 = 20.0;

fn direction(side: Side) -> f32 {
    match side {
        Side::Left => -1.0,
        Side::Right => 1.0,
    }
}

/// The corner points of the step path from `source` to `target`, and where its label sits.
pub fn step_points(source: [f32; 2], source_side: Side, target: [f32; 2], target_side: Side) -> (Vec<[f32; 2]>, [f32; 2]) {
    let (sd, td) = (direction(source_side), direction(target_side));
    let source_gapped = [source[0] + sd * OFFSET, source[1]];
    let target_gapped = [target[0] + td * OFFSET, target[1]];
    let current = if source_gapped[0] < target_gapped[0] { 1.0 } else { -1.0 };
    let center = [(source[0] + target[0]) / 2.0, (source[1] + target[1]) / 2.0];
    let (mut source_offset, mut target_offset) = (0.0, 0.0);
    let (middle, label) = if sd * td == -1.0 {
        let vertical = vec![[center[0], source_gapped[1]], [center[0], target_gapped[1]]];
        let horizontal = vec![[source_gapped[0], center[1]], [target_gapped[0], center[1]]];
        (if sd == current { vertical } else { horizontal }, center)
    } else {
        let source_target = [source_gapped[0], target_gapped[1]];
        let target_source = [target_gapped[0], source_gapped[1]];
        let corner = if sd == current { target_source } else { source_target };
        let diff = (source[0] - target[0]).abs();
        if diff <= OFFSET {
            let gap = (OFFSET - 1.0).min(OFFSET - diff);
            if sd == current {
                source_offset = if source_gapped[0] > source[0] { -1.0 } else { 1.0 } * gap;
            } else {
                target_offset = if target_gapped[0] > target[0] { -1.0 } else { 1.0 } * gap;
            }
        }
        let source_point = [source_gapped[0] + source_offset, source_gapped[1]];
        let target_point = [target_gapped[0] + target_offset, target_gapped[1]];
        let max_x = (source_point[0] - corner[0]).abs().max((target_point[0] - corner[0]).abs());
        let max_y = (source_point[1] - corner[1]).abs().max((target_point[1] - corner[1]).abs());
        let label = if max_x >= max_y {
            [(source_point[0] + target_point[0]) / 2.0, corner[1]]
        } else {
            [corner[0], (source_point[1] + target_point[1]) / 2.0]
        };
        (vec![corner], label)
    };
    let mut points = vec![source, [source_gapped[0] + source_offset, source_gapped[1]]];
    points.extend(middle);
    points.push([target_gapped[0] + target_offset, target_gapped[1]]);
    points.push(target);
    (points, label)
}

fn distance(a: [f32; 2], b: [f32; 2]) -> f32 {
    (a[0] - b[0]).hypot(a[1] - b[1])
}

fn quad(out: &mut Vec<[f32; 2]>, from: [f32; 2], control: [f32; 2], to: [f32; 2]) {
    for step in 1..=6 {
        let k = step as f32 / 6.0;
        let m = 1.0 - k;
        out.push([m * m * from[0] + 2.0 * m * k * control[0] + k * k * to[0], m * m * from[1] + 2.0 * m * k * control[1] + k * k * to[1]]);
    }
}

/// The step path as a polyline, each corner rounded as `getBend` rounds it.
pub fn smooth_step(source: [f32; 2], source_side: Side, target: [f32; 2], target_side: Side) -> (Vec<[f32; 2]>, [f32; 2]) {
    let (points, label) = step_points(source, source_side, target, target_side);
    let mut out = vec![points[0]];
    for i in 1..points.len() - 1 {
        let (a, b, c) = (points[i - 1], points[i], points[i + 1]);
        let bend = (distance(a, b) / 2.0).min(distance(b, c) / 2.0).min(RADIUS);
        if (a[0] == b[0] && b[0] == c[0]) || (a[1] == b[1] && b[1] == c[1]) {
            out.push(b);
            continue;
        }
        if a[1] == b[1] {
            let x_dir = if a[0] < c[0] { -1.0 } else { 1.0 };
            let y_dir = if a[1] < c[1] { 1.0 } else { -1.0 };
            let start = [b[0] + bend * x_dir, b[1]];
            out.push(start);
            quad(&mut out, start, b, [b[0], b[1] + bend * y_dir]);
        } else {
            let x_dir = if a[0] < c[0] { 1.0 } else { -1.0 };
            let y_dir = if a[1] < c[1] { -1.0 } else { 1.0 };
            let start = [b[0], b[1] + bend * y_dir];
            out.push(start);
            quad(&mut out, start, b, [b[0] + bend * x_dir, b[1]]);
        }
    }
    out.push(points[points.len() - 1]);
    (out, label)
}

/// The visible dashes of `points` for an `on`/`off` dash pattern shifted by `phase` (`stroke-dashoffset`: a
/// negative offset moves the dashes toward the line's end).
pub fn dashes(points: &[[f32; 2]], on: f32, off: f32, phase: f32) -> Vec<Vec<[f32; 2]>> {
    let mut out = Vec::new();
    if points.len() < 2 {
        return out;
    }
    let period = on + off;
    let start = phase.rem_euclid(period);
    let (mut drawing, mut left) = if start < on { (true, on - start) } else { (false, period - start) };
    let mut current = vec![points[0]];
    for pair in points.windows(2) {
        let (mut from, to) = (pair[0], pair[1]);
        let mut length = distance(from, to);
        while length > left {
            let k = left / length;
            let cut = [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k];
            if drawing {
                current.push(cut);
                out.push(std::mem::take(&mut current));
            } else {
                current = vec![cut];
            }
            drawing = !drawing;
            length -= left;
            left = if drawing { on } else { off };
            from = cut;
        }
        left -= length;
        if drawing {
            current.push(to);
        }
    }
    if drawing && current.len() > 1 {
        out.push(current);
    }
    out
}

/// How far `point` is from the polyline.
pub fn distance_to(points: &[[f32; 2]], point: [f32; 2]) -> f32 {
    points
        .windows(2)
        .map(|pair| {
            let (a, b) = (pair[0], pair[1]);
            let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
            let length = dx * dx + dy * dy;
            let k = if length == 0.0 { 0.0 } else { (((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / length).clamp(0.0, 1.0) };
            distance(point, [a[0] + dx * k, a[1] + dy * k])
        })
        .fold(f32::INFINITY, f32::min)
}

/// Whether a press at `point` lands on the line.
pub fn hits(points: &[[f32; 2]], point: [f32; 2]) -> bool {
    distance_to(points, point) <= LINE_HIT
}
