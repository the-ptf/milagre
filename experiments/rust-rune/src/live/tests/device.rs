use serde_json::json;

use crate::live::device::{DEVICE_FILE, DeviceFile};

#[test]
fn drafts_and_sidebar_choices_survive_a_restart() {
    let dir = std::env::temp_dir().join(format!("rune-device-file-{}", std::process::id()));
    let file = dir.join(DEVICE_FILE);
    let device = DeviceFile::open(Some(file.clone()));
    assert!(device.drafts().is_empty(), "a missing file starts empty");
    device.save_draft("/work/app#7", "half a thought").unwrap();
    device.save_draft("/work/app#8", "gone soon").unwrap();
    device.save_draft("/work/app#8", "").unwrap();
    device.save_sidebar(json!({ "doneOpen": true })).unwrap();
    let again = DeviceFile::open(Some(file.clone()));
    let drafts: Vec<(String, String)> = again.drafts().into_iter().map(|(key, text)| (key, text.to_string())).collect();
    assert_eq!(drafts, [("/work/app#7".to_owned(), "half a thought".to_owned())]);
    assert_eq!(again.sidebar(), json!({ "doneOpen": true }));
    std::fs::write(&file, "not json").unwrap();
    assert!(DeviceFile::open(Some(file)).drafts().is_empty(), "an unreadable file starts empty");
    let _ = std::fs::remove_dir_all(dir);
}
