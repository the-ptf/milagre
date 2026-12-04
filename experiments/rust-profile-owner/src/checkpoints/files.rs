//! checkpoint-files.cjs `execute`: scan, inspect and apply a Worktree's files without following a symlink out of it.
//! Node runs it in a child process that `chdir`s down each path; here every step is an `openat` from the root's
//! descriptor, checked against the inode it was looked up as.
use super::{glob, js_object, secrets, sha256, Failure};
use serde_json::{json, Map, Value};
use std::{
    ffi::CString,
    os::fd::{AsRawFd, FromRawFd, OwnedFd},
    path::Path,
};

const MAX_FILE: u64 = 5 * 1024 * 1024;
pub const MAX_TOTAL: i64 = 100 * 1024 * 1024;
const RACY_MS: f64 = 2000.0;
const IGNORE: &str = ".milagre/checkpoint-ignore";

#[derive(Clone, Copy)]
struct Stat {
    mode: u32,
    size: u64,
    nlink: u64,
    dev: u64,
    ino: u64,
    mtime_ms: f64,
    ctime_ms: f64,
}

impl Stat {
    fn of(raw: &libc::stat) -> Self {
        let ms = |sec: i64, nsec: i64| sec as f64 * 1000.0 + nsec as f64 / 1e6;
        Self {
            mode: u32::from(raw.st_mode),
            size: raw.st_size as u64,
            nlink: u64::from(raw.st_nlink),
            dev: raw.st_dev as u64,
            ino: raw.st_ino,
            mtime_ms: ms(raw.st_mtime, raw.st_mtime_nsec),
            ctime_ms: ms(raw.st_ctime, raw.st_ctime_nsec),
        }
    }
    fn file(&self) -> bool {
        self.mode & libc::S_IFMT as u32 == libc::S_IFREG as u32
    }
    fn directory(&self) -> bool {
        self.mode & libc::S_IFMT as u32 == libc::S_IFDIR as u32
    }
    fn same_inode(&self, other: &Stat) -> bool {
        self.dev == other.dev && self.ino == other.ino
    }
    fn stamp(&self) -> Vec<Value> {
        vec![
            json!(self.size),
            json!(self.mtime_ms),
            json!(self.ctime_ms),
            json!(self.ino),
            json!(self.dev),
        ]
    }
}

fn os_failure(call: &str, name: &str) -> Failure {
    let error = std::io::Error::last_os_error();
    Failure::Os(
        error.raw_os_error().unwrap_or(0),
        format!("{}, {call} '{name}'", super::node_errno(&error)),
    )
}

fn c(name: &str) -> Result<CString, Failure> {
    CString::new(name).map_err(|_| Failure::Message("Invalid checkpoint path".into()))
}

fn fstat(fd: i32) -> Result<Stat, Failure> {
    let mut raw: libc::stat = unsafe { std::mem::zeroed() };
    if unsafe { libc::fstat(fd, &mut raw) } != 0 {
        return Err(os_failure("fstat", ""));
    }
    Ok(Stat::of(&raw))
}

fn lstat_at(dir: i32, name: &str) -> Result<Stat, Failure> {
    let path = c(name)?;
    let mut raw: libc::stat = unsafe { std::mem::zeroed() };
    if unsafe { libc::fstatat(dir, path.as_ptr(), &mut raw, libc::AT_SYMLINK_NOFOLLOW) } != 0 {
        return Err(os_failure("lstat", name));
    }
    Ok(Stat::of(&raw))
}

fn open_at(dir: i32, name: &str, flags: i32, mode: libc::c_uint) -> Result<OwnedFd, Failure> {
    let path = c(name)?;
    let fd = unsafe { libc::openat(dir, path.as_ptr(), flags | libc::O_CLOEXEC, mode) };
    if fd < 0 {
        return Err(os_failure("open", name));
    }
    Ok(unsafe { OwnedFd::from_raw_fd(fd) })
}

fn read_all(fd: i32, limit: usize) -> Result<Vec<u8>, Failure> {
    let mut buffer = vec![0u8; limit];
    let mut offset = 0;
    while offset < buffer.len() {
        let n = unsafe {
            libc::pread(
                fd,
                buffer[offset..].as_mut_ptr().cast(),
                buffer.len() - offset,
                offset as libc::off_t,
            )
        };
        if n < 0 {
            return Err(os_failure("read", ""));
        }
        if n == 0 {
            break;
        }
        offset += n as usize;
    }
    buffer.truncate(offset);
    Ok(buffer)
}

fn entry(bytes: &[u8], mode: u32) -> Value {
    json!({ "hash": sha256(bytes), "mode": mode & 0o777 })
}

fn same(a: Option<&Value>, b: Option<&Value>) -> bool {
    let text =
        |v: Option<&Value>| serde_json::to_string(v.unwrap_or(&Value::Null)).unwrap_or_default();
    text(a) == text(b)
}

/// checkpoint-files.cjs `partsFor`.
fn parts(name: &str) -> Result<Vec<&str>, Failure> {
    if name.is_empty()
        || name.contains('\\')
        || name.contains('\0')
        || name.starts_with('/')
        || name
            .split('/')
            .any(|p| p.is_empty() || p == "." || p == "..")
    {
        return Err(Failure::Message("Invalid checkpoint path".into()));
    }
    Ok(name.split('/').collect())
}

struct Root {
    fd: OwnedFd,
}

enum Found {
    Blocked,
    Missing,
    Bytes { bytes: Vec<u8>, stat: Stat },
}

impl Root {
    fn open(root: &str, identity: &Value) -> Result<Self, Failure> {
        let fd = open_at(libc::AT_FDCWD, root, libc::O_RDONLY | libc::O_DIRECTORY, 0)?;
        let stat = fstat(fd.as_raw_fd())?;
        if Some(stat.dev) != identity["dev"].as_u64() || Some(stat.ino) != identity["ino"].as_u64()
        {
            return Err(Failure::Message(
                "Checkpoint Worktree identity changed".into(),
            ));
        }
        Ok(Self { fd })
    }

    /// `parent(name, create)`: the folder holding `name`, opened step by step, and its last part.
    fn parent<'a>(&self, name: &'a str, create: bool) -> Result<(OwnedFd, &'a str), Failure> {
        let parts = parts(name)?;
        let mut dir = self
            .fd
            .try_clone()
            .map_err(|e| Failure::Message(e.to_string()))?;
        for part in &parts[..parts.len() - 1] {
            let stat = match lstat_at(dir.as_raw_fd(), part) {
                Ok(stat) => stat,
                Err(Failure::Os(libc::ENOENT, _)) if create => {
                    let path = c(part)?;
                    if unsafe { libc::mkdirat(dir.as_raw_fd(), path.as_ptr(), 0o777) } != 0 {
                        return Err(os_failure("mkdir", part));
                    }
                    lstat_at(dir.as_raw_fd(), part)?
                }
                Err(error) => return Err(error),
            };
            if !stat.directory() {
                return Err(Failure::Message(
                    "Checkpoint path is not a regular directory".into(),
                ));
            }
            let next = open_at(
                dir.as_raw_fd(),
                part,
                libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW,
                0,
            )?;
            if !fstat(next.as_raw_fd())?.same_inode(&stat) {
                return Err(Failure::Message("Checkpoint directory changed".into()));
            }
            dir = next;
        }
        Ok((dir, parts[parts.len() - 1]))
    }

    /// `bytesAt(name, limit)`.
    fn bytes_at(&self, name: &str, limit: u64) -> Result<Found, Failure> {
        match self.read_leaf(name, limit) {
            Err(Failure::Os(libc::ENOENT, _)) => Ok(Found::Missing),
            Err(Failure::Os(libc::ENOTDIR | libc::ELOOP | libc::ENXIO, _)) => Ok(Found::Blocked),
            Err(Failure::Message(message))
                if message.contains("not a regular directory")
                    || message.contains("directory changed") =>
            {
                Ok(Found::Blocked)
            }
            other => other,
        }
    }

    fn read_leaf(&self, name: &str, limit: u64) -> Result<Found, Failure> {
        let (dir, leaf) = self.parent(name, false)?;
        let before = lstat_at(dir.as_raw_fd(), leaf)?;
        if !before.file() || before.nlink > 1 {
            return Ok(Found::Blocked);
        }
        let fd = open_at(
            dir.as_raw_fd(),
            leaf,
            libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_NONBLOCK,
            0,
        )?;
        let stat = fstat(fd.as_raw_fd())?;
        if !stat.file() || stat.nlink > 1 || !before.same_inode(&stat) {
            return Ok(Found::Blocked);
        }
        if stat.size > limit {
            if limit == MAX_FILE {
                return Ok(Found::Blocked);
            }
            return Err(Failure::Message(format!(
                "Checkpoint file exceeds ignore-file limit: {name}"
            )));
        }
        let bytes = read_all(fd.as_raw_fd(), (stat.size + 1).min(limit + 1) as usize)?;
        let end = fstat(fd.as_raw_fd())?;
        if bytes.len() as u64 > limit
            || end.size != stat.size
            || end.mtime_ms != stat.mtime_ms
            || bytes.len() as u64 != stat.size
        {
            return Err(Failure::Message(format!(
                "File changed during checkpoint read: {name}"
            )));
        }
        Ok(Found::Bytes { bytes, stat })
    }

    /// `readRules`: `.milagre/checkpoint-ignore`, one glob per line.
    fn rules(&self) -> Result<Vec<String>, Failure> {
        match self.bytes_at(IGNORE, 64 * 1024)? {
            Found::Blocked => Err(Failure::Message(
                "Checkpoint ignore file must be a regular file".into(),
            )),
            Found::Missing => Ok(Vec::new()),
            Found::Bytes { bytes, .. } => Ok(String::from_utf8_lossy(&bytes)
                .split('\n')
                .map(|line| {
                    milagre_owner_store::tool_activity::js_trim(
                        line.strip_suffix('\r').unwrap_or(line),
                    )
                })
                .filter(|line| !line.is_empty() && !line.starts_with('#'))
                .map(str::to_string)
                .collect()),
        }
    }

    /// `read(name, patterns)`: an entry, or blocked when excluded, unreadable or holding a secret.
    fn read(&self, name: &str, patterns: &[String]) -> Result<Read, Failure> {
        if excluded(name, patterns) {
            return Ok(Read::Blocked);
        }
        Ok(match self.bytes_at(name, MAX_FILE)? {
            Found::Blocked => Read::Blocked,
            Found::Missing => Read::Missing,
            Found::Bytes { bytes, stat } => {
                if secrets::secret_content(&bytes) {
                    Read::Blocked
                } else {
                    Read::Entry {
                        entry: entry(&bytes, stat.mode),
                        bytes,
                        stat,
                    }
                }
            }
        })
    }
}

enum Read {
    Blocked,
    Missing,
    Entry {
        entry: Value,
        bytes: Vec<u8>,
        stat: Stat,
    },
}

fn excluded(name: &str, patterns: &[String]) -> bool {
    secrets::artifact(name)
        || secrets::secret_name(name)
        || patterns.iter().any(|p| glob::matches(name, p))
}

/// What `scan` and `inspect` return.
pub struct Captured {
    pub files: Map<String, Value>,
    pub blocked: Vec<String>,
    pub patterns: Vec<String>,
    pub total: i64,
    pub stamps: Map<String, Value>,
}

/// Where `scan` keeps file contents, and the stamps of files read before.
pub struct Scan<'a> {
    pub blobs: &'a Path,
    pub known: Option<&'a Map<String, Value>>,
}

fn now_ms() -> f64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(0.0)
}

fn write_blob(dest: &Path, bytes: &[u8]) -> Result<(), Failure> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    if dest.exists() {
        return Ok(());
    }
    let temp = dest.with_file_name(format!(
        "{}.{}",
        dest.file_name().unwrap_or_default().to_string_lossy(),
        milagre_owner_store::ownership::random_uuid()
    ));
    let result = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&temp)
        .and_then(|mut file| file.write_all(bytes))
        .and_then(|()| std::fs::rename(&temp, dest));
    let _ = std::fs::remove_file(&temp);
    result.map_err(|error| Failure::Message(error.to_string()))
}

/// `execute({ op: "scan" | "inspect" })`: entries of `names` (smallest first) within `budget` bytes.
pub fn capture(
    root: &str,
    identity: &Value,
    names: &[String],
    budget: i64,
    scan: Option<Scan<'_>>,
) -> Result<Captured, Failure> {
    let opened = Root::open(root, identity)?;
    let patterns = opened.rules()?;
    let budget = budget.min(MAX_TOTAL);
    if let Some(scan) = &scan {
        std::fs::DirBuilder::new()
            .recursive(true)
            .mode_0700()
            .create(scan.blobs)
            .map_err(|error| Failure::Message(error.to_string()))?;
    }
    let stats: Vec<Option<Stat>> = names
        .iter()
        .map(|name| lstat_at(opened.fd.as_raw_fd(), name).ok())
        .collect();
    let mut order: Vec<usize> = (0..names.len()).collect();
    order.sort_by_key(|index| stats[*index].map_or(0, |s| s.size));
    let empty = Map::new();
    let known = scan.as_ref().and_then(|s| s.known).unwrap_or(&empty);
    let settled = now_ms() - RACY_MS;
    let (mut files, mut blocked, mut stamps, mut total) =
        (Vec::new(), Vec::new(), Map::new(), 0i64);
    for index in order {
        let name = &names[index];
        if let (Some(stat), Some(scan), Some(Value::Array(was))) =
            (stats[index], &scan, known.get(name))
        {
            let hash = was.get(5).and_then(Value::as_str).filter(|h| {
                h.len() == 64
                    && h.bytes()
                        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            });
            if stat.file()
                && stat.nlink == 1
                && was.len() >= 5
                && same(
                    Some(&Value::Array(stat.stamp())),
                    Some(&Value::Array(was[..5].to_vec())),
                )
                && was.get(6).and_then(Value::as_u64) == Some(u64::from(stat.mode & 0o777))
                && !excluded(name, &patterns)
                && hash.is_some_and(|h| scan.blobs.join(h).exists())
            {
                if total + stat.size as i64 > budget {
                    blocked.push(name.clone());
                    continue;
                }
                total += stat.size as i64;
                files.push((name.clone(), json!({ "hash": was[5], "mode": was[6] })));
                stamps.insert(name.clone(), Value::Array(was.clone()));
                continue;
            }
        }
        match opened.read(name, &patterns)? {
            Read::Blocked => blocked.push(name.clone()),
            Read::Missing => {}
            Read::Entry { entry, bytes, stat } => {
                if total + bytes.len() as i64 > budget {
                    blocked.push(name.clone());
                    continue;
                }
                total += bytes.len() as i64;
                if let Some(scan) = &scan {
                    if stat.mtime_ms < settled && stat.ctime_ms < settled {
                        let mut stamp = stat.stamp();
                        stamp.push(entry["hash"].clone());
                        stamp.push(entry["mode"].clone());
                        stamps.insert(name.clone(), Value::Array(stamp));
                    }
                    write_blob(&scan.blobs.join(entry["hash"].as_str().unwrap()), &bytes)?;
                }
                files.push((name.clone(), entry));
            }
        }
    }
    Root::open(root, identity)?;
    Ok(Captured {
        files: js_object(files),
        blocked,
        patterns,
        total,
        stamps,
    })
}

trait DirMode {
    fn mode_0700(&mut self) -> &mut Self;
}
impl DirMode for std::fs::DirBuilder {
    fn mode_0700(&mut self) -> &mut Self {
        use std::os::unix::fs::DirBuilderExt;
        self.mode(0o700)
    }
}

/// One file `apply` writes: what it must hold now and what it gets (nothing deletes it).
pub struct Change {
    pub path: String,
    pub expected: Option<Value>,
    pub target: Option<Value>,
}

/// `execute({ op: "apply" })`: the files restored, or the error and how many were restored before it.
pub fn apply(
    root: &str,
    identity: &Value,
    blobs: &Path,
    changes: &[Change],
) -> Result<u64, (Failure, u64)> {
    let mut restored = 0;
    apply_each(root, identity, blobs, changes, &mut restored)
        .map(|()| restored)
        .map_err(|error| (error, restored))
}

fn apply_each(
    root: &str,
    identity: &Value,
    blobs: &Path,
    changes: &[Change],
    restored: &mut u64,
) -> Result<(), Failure> {
    let opened = Root::open(root, identity)?;
    opened.rules()?;
    let verify = |change: &Change| -> Result<(), Failure> {
        let found = opened.read(&change.path, &opened.rules()?)?;
        let ok = match &found {
            Read::Blocked => false,
            Read::Missing => same(None, change.expected.as_ref()),
            Read::Entry { entry, .. } => same(Some(entry), change.expected.as_ref()),
        };
        if ok {
            Ok(())
        } else {
            Err(Failure::Message(
                "Files changed. Preview again before restoring".into(),
            ))
        }
    };
    for change in changes {
        verify(change)?;
    }
    for change in changes {
        verify(change)?;
        let (dir, leaf) = opened.parent(&change.path, change.target.is_some())?;
        let Some(target) = &change.target else {
            let path = c(leaf)?;
            if unsafe { libc::unlinkat(dir.as_raw_fd(), path.as_ptr(), 0) } != 0 {
                return Err(os_failure("unlink", leaf));
            }
            *restored += 1;
            continue;
        };
        let hash = target["hash"].as_str().unwrap_or("");
        let bytes =
            std::fs::read(blobs.join(hash)).map_err(|error| Failure::Message(error.to_string()))?;
        if sha256(&bytes) != hash || secrets::secret_content(&bytes) {
            return Err(Failure::Message(
                "Checkpoint data failed verification".into(),
            ));
        }
        write_target(
            dir.as_raw_fd(),
            leaf,
            change.expected.as_ref(),
            target,
            &bytes,
        )?;
        *restored += 1;
    }
    Ok(())
}

fn descriptor(fd: i32) -> Result<(Stat, Value), Failure> {
    let stat = fstat(fd)?;
    if !stat.file() || stat.nlink > 1 || stat.size > MAX_FILE {
        return Err(Failure::Message(
            "Checkpoint target is not a regular file".into(),
        ));
    }
    let current = read_all(fd, stat.size as usize + 1)?;
    if current.len() as u64 != stat.size {
        return Err(Failure::Message(
            "File changed during checkpoint read".into(),
        ));
    }
    Ok((stat, entry(&current, stat.mode)))
}

fn write_target(
    dir: i32,
    leaf: &str,
    expected: Option<&Value>,
    target: &Value,
    bytes: &[u8],
) -> Result<(), Failure> {
    let changed = |what: &str| Failure::Message(what.into());
    let flags = libc::O_RDWR | libc::O_NOFOLLOW | libc::O_NONBLOCK;
    let mut expected = expected.cloned();
    let mut read_only: Option<(OwnedFd, u32)> = None;
    let fd = match open_at(
        dir,
        leaf,
        flags
            | if expected.is_some() {
                0
            } else {
                libc::O_CREAT | libc::O_EXCL
            },
        0o600,
    ) {
        Ok(fd) => fd,
        Err(Failure::Os(libc::EACCES, message)) => {
            let Some(want) = expected.clone() else {
                return Err(Failure::Os(libc::EACCES, message));
            };
            let handle = open_at(
                dir,
                leaf,
                libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_NONBLOCK,
                0,
            )?;
            let (stat, entry) = descriptor(handle.as_raw_fd())?;
            if !same(Some(&entry), Some(&want)) || !lstat_at(dir, leaf)?.same_inode(&stat) {
                return Err(changed("Checkpoint target changed"));
            }
            let previous = entry["mode"].as_u64().unwrap_or(0) as u32;
            if unsafe { libc::fchmod(handle.as_raw_fd(), (previous | 0o200) as libc::mode_t) } != 0
            {
                return Err(os_failure("fchmod", leaf));
            }
            read_only = Some((handle, previous));
            let fd = open_at(dir, leaf, flags, 0)?;
            if !fstat(fd.as_raw_fd())?.same_inode(&stat) {
                return Err(changed("Checkpoint target changed"));
            }
            let mut adjusted = want;
            adjusted["mode"] = json!(previous | 0o200);
            expected = Some(adjusted);
            fd
        }
        Err(error) => return Err(error),
    };
    let result = (|| {
        let (stat, entry) = descriptor(fd.as_raw_fd())?;
        if expected
            .as_ref()
            .is_some_and(|want| !same(Some(&entry), Some(want)))
        {
            return Err(changed("Files changed. Preview again before restoring"));
        }
        if !lstat_at(dir, leaf)?.same_inode(&stat) {
            return Err(changed("Checkpoint target changed"));
        }
        if unsafe { libc::ftruncate(fd.as_raw_fd(), 0) } != 0 {
            return Err(os_failure("ftruncate", leaf));
        }
        let mut offset = 0;
        while offset < bytes.len() {
            let n = unsafe {
                libc::pwrite(
                    fd.as_raw_fd(),
                    bytes[offset..].as_ptr().cast(),
                    bytes.len() - offset,
                    offset as libc::off_t,
                )
            };
            if n < 0 {
                return Err(os_failure("write", leaf));
            }
            offset += n as usize;
        }
        let mode = target["mode"].as_u64().unwrap_or(0o644) as libc::mode_t;
        if unsafe { libc::fchmod(fd.as_raw_fd(), mode) } != 0
            || unsafe { libc::fsync(fd.as_raw_fd()) } != 0
        {
            return Err(os_failure("fchmod", leaf));
        }
        let last = lstat_at(dir, leaf)?;
        if !last.file() || !last.same_inode(&stat) {
            return Err(changed("Checkpoint target changed during restore"));
        }
        Ok(())
    })();
    if let (Err(_), Some((handle, previous))) = (&result, &read_only) {
        unsafe { libc::fchmod(handle.as_raw_fd(), *previous as libc::mode_t) };
    }
    result
}
