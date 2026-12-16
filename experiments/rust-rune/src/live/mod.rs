//! Live data from Milagre's Node daemon (the `live` feature): the GPUI Preview's `live` crate without its UI.
//!
//! - [`daemon`]: the read-only connections (adopt, `daemon:state-patches`, `daemon:snapshot`, the reads).
//! - [`store`]: the snapshot barrier and the bounded event fold, with [`held`] states and numbered [`patch`]es, the
//!   per-Chat message [`windows`] and the [`runs`] reducer.
//! - [`driver`]: the service thread that syncs, applies released events, reads again, resyncs and warms up paired
//!   computers.
//! - [`source`]: [`source::LiveSource`], the [`crate::data::DataSource`] the shell reads.
//! - [`shell`]: the window's live state, its waker and its off-thread rebuilds.
//!
//! The window picks its source at startup ([`Choice::from_env`]): `MILAGRE_RUNE_SOURCE=fixture` keeps the fixture,
//! anything else reads the daemon; `MILAGRE_RUNE_PROFILE=<data folder>` adopts a throwaway Milagre's daemon instead of
//! the installed one. A headless run (`--snap`) keeps the fixture unless one of the two names a daemon.

pub mod browser;
pub mod calls;
pub mod canvas;
pub mod context;
pub mod daemon;
pub mod device;
pub mod driver;
pub mod follow;
pub mod held;
pub mod host;
pub mod map;
pub mod patch;
pub mod reads;
pub mod review;
pub mod routines;
pub mod runs;
pub mod search;
pub mod shell;
pub mod source;
pub mod store;
pub mod terminals;
pub mod topics;
pub mod uploads;
pub mod windows;
pub mod writes;

#[cfg(test)]
mod tests;

use std::path::PathBuf;

pub use driver::{Live, block_on};
pub use source::LiveSource;

/// The environment variable that picks the window's source: `fixture` or `daemon`.
pub const SOURCE_VAR: &str = "MILAGRE_RUNE_SOURCE";
/// The environment variable naming a throwaway Milagre data folder whose daemon the window adopts.
pub const PROFILE_VAR: &str = "MILAGRE_RUNE_PROFILE";

/// Where the window's data comes from.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Choice {
    Fixture,
    /// Milagre's daemon: the installed one (`None`), or the one of a data folder.
    Daemon(Option<PathBuf>),
}

impl Choice {
    /// [`SOURCE_VAR`] and [`PROFILE_VAR`] as given, for a window or a `headless` run.
    pub fn from_vars(source: Option<&str>, profile: Option<&str>, headless: bool) -> Choice {
        let source = source.filter(|source| !source.is_empty());
        let profile = profile.filter(|profile| !profile.is_empty());
        let unnamed = source.is_none() && profile.is_none();
        if source.is_some_and(|source| source.eq_ignore_ascii_case("fixture")) || (headless && unnamed) {
            return Choice::Fixture;
        }
        Choice::Daemon(profile.map(PathBuf::from))
    }

    /// The choice this process's environment makes.
    pub fn from_env() -> Choice {
        let source = std::env::var(SOURCE_VAR).ok();
        let profile = std::env::var(PROFILE_VAR).ok();
        Choice::from_vars(source.as_deref(), profile.as_deref(), rune::is_headless())
    }
}

/// `key` as `computer` names it: without its `<computer>|` prefix.
pub fn bare_key<'a>(computer: &str, key: &'a str) -> &'a str {
    key.strip_prefix(computer).and_then(|rest| rest.strip_prefix('|')).unwrap_or(key)
}
