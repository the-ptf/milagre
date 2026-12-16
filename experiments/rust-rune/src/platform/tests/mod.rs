mod actions;
mod clipboard;
mod deep_link;
mod keys;
mod menu;
mod notify;
mod openers;
mod updates;
mod window_state;

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

/// A new empty directory under the system's temporary folder, removed when dropped.
pub struct TempDir(PathBuf);

impl TempDir {
    pub fn new(name: &str) -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("milagre-rune-{name}-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("temp dir");
        Self(std::fs::canonicalize(&dir).expect("temp dir path"))
    }

    pub fn path(&self) -> &Path {
        &self.0
    }

    pub fn file(&self, relative: &str, contents: &[u8]) -> PathBuf {
        let path = self.0.join(relative);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).expect("parent dir");
        }
        std::fs::write(&path, contents).expect("write file");
        path
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn background_reads_the_desktops_values() {
    for on in ["1", "true", "TRUE", "yes", " Yes "] {
        assert!(super::background_value(on), "{on}");
    }
    for off in ["", "0", "false", "no", "on"] {
        assert!(!super::background_value(off), "{off}");
    }
}

#[test]
fn write_json_replaces_the_file_whole() {
    let dir = TempDir::new("write-json");
    let path = dir.path().join("nested/state.json");
    super::write_json(&path, &serde_json::json!({ "a": 1 })).expect("first write");
    super::write_json(&path, &serde_json::json!({ "b": 2 })).expect("second write");
    let read: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&path).expect("read")).expect("json");
    assert_eq!(read, serde_json::json!({ "b": 2 }));
    assert!(!dir.path().join("nested/state.json.tmp").exists());
}
