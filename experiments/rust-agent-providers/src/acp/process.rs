//! Process and file helpers Node takes from `process-tree.cjs`, `fs.mkdtemp` and `crypto.randomUUID`.
use std::{
    collections::hash_map::RandomState,
    hash::{BuildHasher, Hasher},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

fn random_u64(salt: u64) -> u64 {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let mut hasher = RandomState::new().build_hasher();
    hasher.write_u64(COUNTER.fetch_add(1, Ordering::Relaxed));
    hasher.write_u64(salt);
    hasher.write_u128(
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|elapsed| elapsed.as_nanos())
            .unwrap_or_default(),
    );
    hasher.finish()
}

/// A random version 4 UUID, as `crypto.randomUUID()`.
pub fn uuid() -> String {
    let mut bytes = [0u8; 16];
    bytes[..8].copy_from_slice(&random_u64(1).to_le_bytes());
    bytes[8..].copy_from_slice(&random_u64(2).to_le_bytes());
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let hex: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
    format!(
        "{}-{}-{}-{}-{}",
        &hex[..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..]
    )
}

/// antigravity-acp.cjs `makeTempDir(root, kind)`: `<root>/<kind>-<pid>-XXXXXX`, the root private to this user.
pub fn make_temp_dir(root: &Path, kind: &str) -> std::io::Result<PathBuf> {
    let mut builder = std::fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(root)?;
    const LETTERS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    for attempt in 0..100 {
        let mut seed = random_u64(attempt);
        let suffix: String = (0..6)
            .map(|_| {
                let letter = LETTERS[(seed % LETTERS.len() as u64) as usize] as char;
                seed /= LETTERS.len() as u64;
                letter
            })
            .collect();
        let path = root.join(format!("{kind}-{}-{suffix}", std::process::id()));
        let mut single = std::fs::DirBuilder::new();
        #[cfg(unix)]
        std::os::unix::fs::DirBuilderExt::mode(&mut single, 0o700);
        match single.create(&path) {
            Ok(()) => return Ok(path),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error),
        }
    }
    Err(std::io::Error::new(
        std::io::ErrorKind::AlreadyExists,
        "no free temporary directory name",
    ))
}

/// A process below the agent that left its group, as `descendantsOf` finds it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Descendant {
    pub pid: i32,
    pub pgid: i32,
}

/// `descendantsOf(pid)` without the ones still in the agent's own group (`pgid === pid`).
pub async fn escaped_descendants(pid: u32) -> Vec<Descendant> {
    let Ok(output) = tokio::process::Command::new("ps")
        .args(["-A", "-o", "pid=,ppid=,pgid="])
        .output()
        .await
    else {
        return Vec::new();
    };
    let table: Vec<(i32, i32, i32)> = String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter_map(|line| {
            let mut fields = line.split_whitespace().map(str::parse::<i32>);
            match (fields.next(), fields.next(), fields.next()) {
                (Some(Ok(child)), Some(Ok(parent)), Some(Ok(pgid))) => Some((child, parent, pgid)),
                _ => None,
            }
        })
        .collect();
    let root = pid as i32;
    let mut found: Vec<Descendant> = Vec::new();
    let mut queue = vec![root];
    while let Some(parent) = queue.pop() {
        for (child, _, pgid) in table.iter().filter(|(_, ppid, _)| *ppid == parent) {
            if *child == root || found.iter().any(|other| other.pid == *child) {
                continue;
            }
            found.push(Descendant {
                pid: *child,
                pgid: *pgid,
            });
            queue.push(*child);
        }
    }
    found.retain(|entry| entry.pgid != root);
    found
}

/// Signals each escaped descendant as `killTree` does: a group leader's whole group, otherwise the process.
pub fn signal_descendants(descendants: &[Descendant], signal: i32) {
    #[cfg(unix)]
    for entry in descendants {
        let leader = descendants
            .iter()
            .any(|other| other.pid == entry.pgid && other.pgid == other.pid);
        let target = if leader { -entry.pgid } else { entry.pid };
        // SAFETY: kill(2) only sends a signal; the pids came from ps a moment ago.
        unsafe {
            libc::kill(target, signal);
        }
    }
    #[cfg(not(unix))]
    let _ = (descendants, signal);
}
