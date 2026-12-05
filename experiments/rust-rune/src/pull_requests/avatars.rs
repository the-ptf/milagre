//! GitHub avatars (main's `Avatar` in `pr/Properties.tsx`): `https://github.com/<login>.png?size=40` in a circle on
//! the Pull requests page's rows and in the PR panel, with the initials until the picture lands and when it fails.
//!
//! The source fetches them ([`DataSource::avatar`]): the live one from GitHub off the window's thread, through a
//! day's cache in Rune's own state folder (main leans on the browser's cache); the fixture draws an identicon of each
//! made-up login, so no run outside the live app asks GitHub about anyone.

use std::collections::HashMap;

use rune::{El, Pixels, SurfaceFit, el};

use crate::app::State;
use crate::data::Picture;
use crate::theme::Look;
use crate::workspace::panel::changes::kit::avatar;
use crate::workspace::panel::pr::rules::initials;

/// The fetches in flight at once; the rest start as those land.
pub const AT_ONCE: usize = 6;

/// Each login's picture, as far as it got.
#[derive(Default)]
pub struct Avatars {
    faces: HashMap<String, Face>,
}

enum Face {
    Loading,
    Ready(Pixels),
    Failed,
}

impl Avatars {
    /// `login`'s picture, once it has landed.
    pub fn picture(&self, login: &str) -> Option<&Pixels> {
        match self.faces.get(login) {
            Some(Face::Ready(pixels)) => Some(pixels),
            _ => None,
        }
    }

    /// Whether `login`'s picture failed: no such user, an invalid login, or no network.
    pub fn failed(&self, login: &str) -> bool {
        matches!(self.faces.get(login), Some(Face::Failed))
    }

    /// The fetches in flight.
    pub fn loading(&self) -> usize {
        self.faces.values().filter(|face| matches!(face, Face::Loading)).count()
    }
}

/// Whether `login` can be a GitHub user's: letters, digits and inner hyphens, at most 39 characters. Bots
/// (`dependabot[bot]`) and teams have no picture at `github.com/<login>.png`.
pub fn valid(login: &str) -> bool {
    (1..=39).contains(&login.len())
        && !login.starts_with('-')
        && !login.ends_with('-')
        && login.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// `Avatar`: `login`'s picture in a circle `size` wide once it has landed, its initials until then.
pub fn face(s: &State, look: Look, login: &str, size: f32) -> El {
    match s.pull_requests.avatars.picture(login) {
        Some(pixels) => el()
            .size(size, size)
            .radius(size / 2.0)
            .clip_rounded(size / 2.0)
            .fill(look.t.field)
            .a11y_hidden()
            .pixels_fit(pixels, SurfaceFit::Fill),
        None => avatar(look, &initials(login), size),
    }
}

/// The logins the page and the PR panel draw that have no picture yet.
fn wanted(s: &State) -> Vec<String> {
    let faces = &s.pull_requests.avatars.faces;
    let mut logins: Vec<String> = Vec::new();
    let mut want = |login: &str| {
        if !login.is_empty() && !faces.contains_key(login) && !logins.iter().any(|seen| seen == login) {
            logins.push(login.to_string());
        }
    };
    if s.pull_requests.open {
        let rows = s.pull_requests.lists.values().filter_map(|listing| listing.list.as_ref()).flat_map(|list| &list.items);
        for author in rows.filter_map(|row| row.author.as_deref()) {
            want(author);
        }
    }
    if let Some(pr) = s.review.pr.detail.ok() {
        want(&pr.author);
        for reviewer in pr.reviewers.iter().filter(|reviewer| !reviewer.team) {
            want(&reviewer.login);
        }
        for comment in pr.comments.iter().chain(pr.threads.iter().flat_map(|thread| &thread.comments)) {
            want(&comment.author);
        }
    }
    logins
}

/// Starts fetching the pictures drawn and not asked for yet, [`AT_ONCE`] at a time. Whether anything moved.
pub fn poll(s: &mut State) -> bool {
    let mut moved = false;
    for login in wanted(s) {
        if !valid(&login) {
            s.pull_requests.avatars.faces.insert(login, Face::Failed);
            moved = true;
            continue;
        }
        if s.pull_requests.avatars.loading() >= AT_ONCE {
            break;
        }
        s.pull_requests.avatars.faces.insert(login.clone(), Face::Loading);
        let fetch = s.source.avatar(login.as_str().into());
        s.settings_await(format!("avatars/{login}"), fetch, move |s, answer| {
            let face = match answer {
                Ok(Some(picture)) if picture.fits() => Face::Ready(Pixels::from_rgba(picture.width, picture.height, picture.rgba)),
                _ => Face::Failed,
            };
            s.pull_requests.avatars.faces.insert(login, face);
        });
        moved = true;
    }
    moved
}

/// GitHub's identicon for a login without a photo: a 5 × 5 pattern mirrored about its middle column, in one colour
/// the login picks on a light ground, 40 px square.
pub fn identicon(login: &str) -> Picture {
    const CELL: u32 = 8;
    const SIDE: u32 = CELL * 5;
    let hash = login.bytes().fold(2_166_136_261_u32, |h, b| (h ^ u32::from(b)).wrapping_mul(16_777_619));
    let hue = (hash % 360) as f32;
    let ink = hsl(hue, 0.55, 0.55);
    let ground = [240, 240, 240];
    let on = |col: u32, row: u32| hash.rotate_left(row * 3 + col.min(4 - col) * 15) & 1 == 1;
    let mut rgba = Vec::with_capacity((SIDE * SIDE * 4) as usize);
    for y in 0..SIDE {
        for x in 0..SIDE {
            let color = if on(x / CELL, y / CELL) { ink } else { ground };
            rgba.extend_from_slice(&[color[0], color[1], color[2], 255]);
        }
    }
    Picture { width: SIDE, height: SIDE, rgba }
}

fn hsl(hue: f32, saturation: f32, lightness: f32) -> [u8; 3] {
    let chroma = (1.0 - (2.0 * lightness - 1.0).abs()) * saturation;
    let x = chroma * (1.0 - ((hue / 60.0) % 2.0 - 1.0).abs());
    let (r, g, b) = match (hue / 60.0) as u32 {
        0 => (chroma, x, 0.0),
        1 => (x, chroma, 0.0),
        2 => (0.0, chroma, x),
        3 => (0.0, x, chroma),
        4 => (x, 0.0, chroma),
        _ => (chroma, 0.0, x),
    };
    let m = lightness - chroma / 2.0;
    [r, g, b].map(|channel| ((channel + m) * 255.0).round().clamp(0.0, 255.0) as u8)
}

/// How long a cached picture is used before GitHub is asked again; an older one still shows when GitHub can't be
/// reached.
#[cfg(feature = "live")]
const KEEP: std::time::Duration = std::time::Duration::from_secs(24 * 60 * 60);

/// The largest picture read, well over a 40 px PNG.
#[cfg(feature = "live")]
const MAX_BYTES: u64 = 512 * 1024;

/// `login`'s picture from GitHub, through the day's cache; `None` when GitHub has no such user.
#[cfg(feature = "live")]
pub fn fetch(login: &str) -> anyhow::Result<Option<Picture>> {
    if cfg!(test) || !valid(login) {
        return Ok(None);
    }
    let cached = crate::platform::state_dir().map(|dir| dir.join("avatars").join(login.to_ascii_lowercase()));
    let kept = cached.as_ref().and_then(|path| {
        let age = std::fs::metadata(path).ok()?.modified().ok()?.elapsed().unwrap_or_default();
        Some((std::fs::read(path).ok()?, age < KEEP))
    });
    let bytes = match kept {
        Some((bytes, true)) => bytes,
        stale => match ureq::get(&format!("https://github.com/{login}.png?size=40")).call() {
            Ok(response) => {
                let bytes = response.into_body().with_config().limit(MAX_BYTES).read_to_vec()?;
                if let Some(path) = &cached {
                    if let Some(dir) = path.parent() {
                        drop(std::fs::create_dir_all(dir));
                    }
                    drop(std::fs::write(path, &bytes));
                }
                bytes
            }
            Err(ureq::Error::StatusCode(_)) => return Ok(None),
            Err(error) => match stale {
                Some((bytes, _)) => bytes,
                None => return Err(error.into()),
            },
        },
    };
    let image = image::load_from_memory(&bytes)?.to_rgba8();
    Ok(Some(Picture { width: image.width(), height: image.height(), rgba: image.into_raw() }))
}
