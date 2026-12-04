//! Where the Browser panel's engine keeps each session on disk: one folder per partition under the app's own state
//! folder (`<state>/Browser/<partition>.<generation>`), never Milagre's profile. Chromium only opens a profile that
//! sits directly in its root cache path, so the generation is part of the folder's name.
//!
//! Sign out can't delete a folder Chromium has open, so it starts the session over in the next generation: the
//! computer's next pages open signed out at once, and [`Profiles::sweep`] deletes the old generations at the next
//! launch, before the engine opens anything.

use std::io;
use std::path::{Path, PathBuf};

use super::Session;

/// The profile root's folder in the app's state folder.
pub const DIR_NAME: &str = "Browser";

/// The profile folders of one app run.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Profiles {
    root: PathBuf,
}

impl Profiles {
    pub fn new(root: impl Into<PathBuf>) -> Profiles {
        Profiles { root: root.into() }
    }

    /// The profiles in the app's state folder.
    pub fn in_state_dir(state: &Path) -> Profiles {
        Profiles::new(state.join(DIR_NAME))
    }

    /// Chromium's root cache path: every session's folder is inside it.
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// The folder `session` keeps its sign-ins in now, made when missing; `None` for a session that keeps nothing.
    pub fn folder(&self, session: &Session) -> Option<PathBuf> {
        let name = session.dir_name()?;
        let generation = self.generations().into_iter().filter(|(base, _)| base == name).map(|(_, n)| n).max().unwrap_or(1);
        self.made(name, generation)
    }

    /// Sign out: `session` moves to an empty folder, returned; the one it leaves goes at the next [`sweep`].
    ///
    /// [`sweep`]: Profiles::sweep
    pub fn retire(&self, session: &Session) -> Option<PathBuf> {
        let name = session.dir_name()?;
        let current = self.generations().into_iter().filter(|(base, _)| base == name).map(|(_, n)| n).max().unwrap_or(1);
        self.made(name, current + 1)
    }

    /// Deletes every generation but each partition's newest. Runs before the engine starts.
    pub fn sweep(&self) -> io::Result<()> {
        let found = self.generations();
        for (name, generation) in &found {
            if found.iter().any(|(other, newer)| other == name && newer > generation) {
                std::fs::remove_dir_all(self.root.join(format!("{name}.{generation}")))?;
            }
        }
        Ok(())
    }

    fn made(&self, name: &str, generation: u64) -> Option<PathBuf> {
        let folder = self.root.join(format!("{name}.{generation}"));
        std::fs::create_dir_all(&folder).ok()?;
        Some(folder)
    }

    fn generations(&self) -> Vec<(String, u64)> {
        let Ok(entries) = std::fs::read_dir(&self.root) else { return Vec::new() };
        entries
            .flatten()
            .filter(|entry| entry.path().is_dir())
            .filter_map(|entry| {
                let file = entry.file_name().into_string().ok()?;
                let (name, generation) = file.rsplit_once('.')?;
                Some((name.to_owned(), generation.parse().ok()?))
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("milagre-rune-profiles-{name}-{}", std::process::id()));
        drop(std::fs::remove_dir_all(&dir));
        dir
    }

    #[test]
    fn each_session_keeps_one_folder_across_launches() {
        let state = temp("stable");
        let profiles = Profiles::in_state_dir(&state);
        let mac = profiles.folder(&Session::this_computer()).unwrap();
        assert_eq!(mac, state.join("Browser/milagre-browser.1"));
        assert!(mac.is_dir());
        assert_eq!(Profiles::in_state_dir(&state).folder(&Session::this_computer()), Some(mac.clone()), "the next launch finds it");
        let tianxu = profiles.folder(&Session::computer("tianxu", Some(51000))).unwrap();
        assert_ne!(tianxu, mac);
        assert_eq!(tianxu.parent(), Some(profiles.root()), "Chromium opens only a profile directly in its root cache path");
        assert_eq!(profiles.folder(&Session::computer("tianxu", None)), Some(tianxu), "the proxy doesn't change the folder");
        assert!(profiles.folder(&Session::isolated()).is_none());
        drop(std::fs::remove_dir_all(state));
    }

    #[test]
    fn signing_out_starts_over_and_the_next_launch_deletes_the_old_folder() {
        let state = temp("retire");
        let profiles = Profiles::in_state_dir(&state);
        let mac = Session::this_computer();
        let tianxu = Session::computer("tianxu", None);
        let old = profiles.folder(&mac).unwrap();
        std::fs::write(old.join("Cookies"), "signed in").unwrap();
        let kept = profiles.folder(&tianxu).unwrap();
        std::fs::write(kept.join("Cookies"), "signed in").unwrap();

        std::fs::create_dir_all(profiles.root().join("Crashpad")).unwrap();
        let fresh = profiles.retire(&mac).unwrap();
        assert_eq!(fresh.parent(), Some(profiles.root()));
        assert_ne!(fresh, old);
        assert_eq!(profiles.folder(&mac), Some(fresh.clone()), "the next page opens signed out");
        assert!(std::fs::read_dir(&fresh).unwrap().next().is_none());
        assert!(old.join("Cookies").exists(), "the open folder stays until the engine has let go of it");

        profiles.sweep().unwrap();
        assert!(!old.exists());
        assert!(fresh.is_dir());
        assert!(kept.join("Cookies").exists(), "another computer's sign-ins stay");
        assert!(profiles.root().join("Crashpad").is_dir(), "Chromium's own folders stay");
        assert!(profiles.retire(&Session::isolated()).is_none());
        drop(std::fs::remove_dir_all(state));
    }

    #[test]
    fn sweeping_a_missing_root_does_nothing() {
        let state = temp("missing");
        Profiles::in_state_dir(&state).sweep().unwrap();
        assert!(!state.exists());
    }
}
