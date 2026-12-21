//! Agent tool results small enough for an agent's context, as packages/core/src/tool-result-limit.cjs keeps them.
use crate::ownership::random_uuid;
use std::{
    io::{Error, Result, Write},
    os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};

pub const TOOL_RESULT_LIMIT: usize = 50_000;
const KEEP: Duration = Duration::from_secs(24 * 60 * 60);

/// `milagre-tool-results-<uid>` in the system's temporary folder.
pub fn tool_results_directory() -> PathBuf {
    let temp = std::env::temp_dir();
    std::fs::canonicalize(&temp)
        .unwrap_or(temp)
        .join(format!("milagre-tool-results-{}", user()))
}

fn user() -> u32 {
    rustix::process::getuid().as_raw()
}

fn prepare(directory: &Path) -> Result<()> {
    std::fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(directory)?;
    let stat = std::fs::symlink_metadata(directory)?;
    if stat.is_dir() && stat.uid() == user() && stat.mode() & 0o777 == 0o700 {
        Ok(())
    } else {
        Err(Error::other("not a private directory"))
    }
}

fn prune(directory: &Path, now: SystemTime) -> Result<()> {
    for entry in std::fs::read_dir(directory)?.flatten() {
        let old = entry
            .metadata()
            .and_then(|stat| stat.modified())
            .is_ok_and(|at| now.duration_since(at).is_ok_and(|age| age > KEEP));
        if old {
            let _ = std::fs::remove_file(entry.path());
        }
    }
    Ok(())
}

fn save(name: &str, text: &str, directory: &Path) -> Result<PathBuf> {
    prepare(directory)?;
    prune(directory, SystemTime::now())?;
    let safe: String = name
        .encode_utf16()
        .map(|unit| match u8::try_from(unit).map(char::from) {
            Ok(c) if c.is_ascii_alphanumeric() || c == '_' || c == '-' => c,
            _ => '_',
        })
        .collect();
    let file = directory.join(format!("{safe}-{}.txt", random_uuid()));
    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&file)?
        .write_all(text.as_bytes())?;
    Ok(file)
}

fn grouped(number: usize) -> String {
    let digits = number.to_string();
    let mut out = String::new();
    for (index, digit) in digits.chars().enumerate() {
        if index > 0 && (digits.len() - index).is_multiple_of(3) {
            out.push(',');
        }
        out.push(digit);
    }
    out
}

/// An oversized result is saved whole to a file the agent can read, and only its start is returned.
pub fn fit_tool_result(name: &str, text: String) -> String {
    fit(name, text, TOOL_RESULT_LIMIT, &tool_results_directory())
}

fn fit(name: &str, text: String, limit: usize, directory: &Path) -> String {
    let length = text.encode_utf16().count();
    if length <= limit {
        return text;
    }
    let start = String::from_utf16_lossy(&text.encode_utf16().take(limit).collect::<Vec<_>>());
    let head = format!(
        "{start}\n\n[Milagre cut this result at {} of {} characters.",
        grouped(limit),
        grouped(length)
    );
    match save(name, &text, directory) {
        Ok(file) => format!(
            "{head} The whole result is in {}: read it in parts, or ask the tool for less (a limit, range, tab or id).]",
            file.display()
        ),
        Err(_) => format!("{head} Ask the tool for less (a limit, range, tab or id).]"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_oversized_result_is_cut_and_saved_whole() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("results");
        assert_eq!(fit("chat_list", "short".into(), 5, &folder), "short");
        assert!(!folder.exists());
        let text = "é".repeat(1_234);
        let cut = fit("chat/list", text.clone(), 1_000, &folder);
        assert!(cut.starts_with(&"é".repeat(1_000)));
        assert!(cut.contains(
            "[Milagre cut this result at 1,000 of 1,234 characters. The whole result is in "
        ));
        let saved = std::fs::read_dir(&folder).unwrap().next().unwrap().unwrap();
        assert!(saved
            .file_name()
            .to_string_lossy()
            .starts_with("chat_list-"));
        assert_eq!(std::fs::read_to_string(saved.path()).unwrap(), text);
        assert_eq!(saved.metadata().unwrap().mode() & 0o777, 0o600);
    }

    #[test]
    fn a_folder_others_can_open_is_never_written_to() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("results");
        std::fs::DirBuilder::new()
            .mode(0o755)
            .create(&folder)
            .unwrap();
        let cut = fit("chat_list", "x".repeat(20), 10, &folder);
        assert!(
            cut.ends_with("of 20 characters. Ask the tool for less (a limit, range, tab or id).]")
        );
        assert_eq!(std::fs::read_dir(&folder).unwrap().count(), 0);
    }
}
