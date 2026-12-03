//! A colour as data: a fixture Project's tile or a provider's brand colour, before a UI draws it.

/// A colour as CSS writes it: gamma-encoded sRGB channels and straight alpha, each from 0 to 1. A UI that works in
/// linear light converts it on the way in, for example by parsing [`Rgba::to_hex`].
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Rgba {
    pub r: f32,
    pub g: f32,
    pub b: f32,
    pub a: f32,
}

impl Rgba {
    /// `#rrggbbaa`, each channel rounded to a byte.
    pub fn to_hex(self) -> String {
        let byte = |channel: f32| (channel.clamp(0.0, 1.0) * 255.0).round() as u8;
        format!("#{:02x}{:02x}{:02x}{:02x}", byte(self.r), byte(self.g), byte(self.b), byte(self.a))
    }
}

/// Parses `#rrggbb` or `#rrggbbaa` at compile time. A malformed literal fails the build.
pub const fn hex(s: &str) -> Rgba {
    let b = s.as_bytes();
    assert!(b.len() == 7 || b.len() == 9, "colour must be #rrggbb or #rrggbbaa");
    assert!(b[0] == b'#', "colour must start with #");
    let a = if b.len() == 9 { byte(b, 7) } else { 255 };
    Rgba { r: byte(b, 1) as f32 / 255.0, g: byte(b, 3) as f32 / 255.0, b: byte(b, 5) as f32 / 255.0, a: a as f32 / 255.0 }
}

const fn byte(b: &[u8], at: usize) -> u8 {
    nibble(b[at]) * 16 + nibble(b[at + 1])
}

const fn nibble(c: u8) -> u8 {
    match c {
        b'0'..=b'9' => c - b'0',
        b'a'..=b'f' => c - b'a' + 10,
        b'A'..=b'F' => c - b'A' + 10,
        _ => panic!("colour has a non-hex digit"),
    }
}
