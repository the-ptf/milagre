use serde_json::{Value, json};

use crate::data::SettingsMap;
use crate::live::source::{read_settings_file, write_settings_file};

#[test]
fn the_windows_own_settings_survive_a_restart_without_the_daemons_keys() {
    let dir = std::env::temp_dir().join(format!("rune-settings-file-{}", std::process::id()));
    let file = dir.join("settings.json");
    assert!(read_settings_file(&file).is_empty(), "a missing file starts empty");
    let mut saved = SettingsMap::new();
    saved.insert("defaultModelId".into(), json!("claude-opus-5-5"));
    saved.insert("dictationEnabled".into(), Value::Bool(false));
    saved.insert("followUps".into(), json!("queue"));
    saved.insert("autoUpdate".into(), Value::Bool(true));
    write_settings_file(&file, &saved).unwrap();
    let read = read_settings_file(&file);
    assert_eq!(read.get("defaultModelId"), Some(&json!("claude-opus-5-5")));
    assert_eq!(read.get("dictationEnabled"), Some(&Value::Bool(false)));
    assert!(!read.contains_key("followUps") && !read.contains_key("autoUpdate"), "the daemon keeps its own: {read:?}");
    std::fs::write(&file, "not json").unwrap();
    assert!(read_settings_file(&file).is_empty(), "an unreadable file starts empty");
    let _ = std::fs::remove_dir_all(dir);
}
