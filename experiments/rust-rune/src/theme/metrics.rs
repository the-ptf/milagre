//! DESIGN.md "Shape" and "Density": radii, control heights and the header, in points.

pub const RADIUS_INLINE: f32 = 4.0;
pub const RADIUS_CHIP: f32 = 6.0;
pub const RADIUS_CONTROL: f32 = 8.0;
pub const RADIUS_CARD: f32 = 10.0;
pub const RADIUS_WINDOW: f32 = 14.0;

pub const CONTROL_XS: f32 = 24.0;
pub const CONTROL_SM: f32 = 28.0;
pub const CONTROL_MD: f32 = 32.0;
pub const CONTROL_LG: f32 = 36.0;
pub const ROW_TWO_LINE: f32 = 48.0;
pub const HEADER_HEIGHT: f32 = 44.0;

/// A Project tile's corner for its size: 4 at 16, 6 up to 24, 10 up to 40, 20 above.
pub fn project_avatar_radius(size: f32) -> f32 {
    match size {
        s if s <= 16.0 => 4.0,
        s if s <= 24.0 => 6.0,
        s if s <= 40.0 => 10.0,
        _ => 20.0,
    }
}
