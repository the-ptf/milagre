//! checkpoints.cjs `createCheckpoints`: a task's files before and after it, kept under `<dataDir>/checkpoints` in the
//! layout Node reads (`<id>/manifest.json` and `blobs/<sha256>`), and Undo / Redo of them.
mod files;
pub(crate) mod git;
pub mod glob;
pub mod secrets;

use milagre_owner_store::{ownership::random_uuid, tool_activity::js_trim};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    os::unix::fs::MetadataExt,
    path::{Path, PathBuf},
};

const PREVIEW_MS: i64 = 10 * 60 * 1000;

pub(crate) enum Failure {
    Os(i32, String),
    Message(String),
}

impl Failure {
    fn text(self) -> String {
        match self {
            Failure::Os(_, text) | Failure::Message(text) => text,
        }
    }
}

/// libuv's `CODE: description` for an errno, as Node puts it at the front of a file-system error.
pub(crate) fn node_errno(error: &std::io::Error) -> String {
    let code = match error.raw_os_error() {
        Some(libc::ENOENT) => "ENOENT: no such file or directory",
        Some(libc::EACCES) => "EACCES: permission denied",
        Some(libc::ENOTDIR) => "ENOTDIR: not a directory",
        Some(libc::EISDIR) => "EISDIR: illegal operation on a directory",
        Some(libc::EEXIST) => "EEXIST: file already exists",
        Some(libc::ELOOP) => "ELOOP: too many symbolic links encountered",
        Some(libc::EPERM) => "EPERM: operation not permitted",
        _ => return error.to_string(),
    };
    code.to_string()
}

fn io_text(error: &std::io::Error, call: &str, path: &Path) -> String {
    format!("{}, {call} '{}'", node_errno(error), path.display())
}

pub(crate) fn sha256(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

fn array_index(key: &str) -> Option<u32> {
    let value: u32 = key.parse().ok()?;
    (value != u32::MAX && value.to_string() == key).then_some(value)
}

/// An object as JavaScript orders its keys: array indices first, ascending, then the rest as inserted.
pub(crate) fn js_object(entries: Vec<(String, Value)>) -> Map<String, Value> {
    let (mut indices, rest): (Vec<_>, Vec<_>) = entries
        .into_iter()
        .partition(|(key, _)| array_index(key).is_some());
    indices.sort_by_key(|(key, _)| array_index(key));
    indices.into_iter().chain(rest).collect()
}

fn reorder(files: &mut Value) {
    if let Some(map) = files.as_object_mut() {
        *map = js_object(std::mem::take(map).into_iter().collect());
    }
}

fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn text(value: &Value) -> String {
    serde_json::to_string(value).unwrap_or_default()
}

fn same(a: &Value, b: &Value) -> bool {
    text(a) == text(b)
}

fn entry_at(files: Option<&Value>, name: &str) -> Value {
    files
        .and_then(|f| f.get(name))
        .cloned()
        .unwrap_or(Value::Null)
}

fn blocked(snapshot: Option<&Value>, name: &str) -> bool {
    snapshot
        .and_then(|s| s["blocked"].as_array())
        .is_some_and(|list| list.iter().any(|item| item == name))
}

fn utf16_sorted(mut names: Vec<String>) -> Vec<String> {
    names.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    names.dedup();
    names
}

fn snapshots(item: &Value, field: &str) -> Vec<Value> {
    item[field].as_array().cloned().unwrap_or_default()
}

fn root_of(snapshot: &Value) -> String {
    snapshot["identity"]["root"]
        .as_str()
        .unwrap_or("")
        .to_string()
}

fn valid_id(id: &Value) -> Option<&str> {
    id.as_str().filter(|id| {
        id.len() == 36
            && id
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b) || b == b'-')
    })
}

/// `summary(item)`: what the list and previews show of a checkpoint.
fn summary(item: &Value) -> Map<String, Value> {
    let mut out = Map::new();
    for key in [
        "id",
        "createdAt",
        "completedAt",
        "kind",
        "permissionMode",
        "excluded",
    ] {
        if let Some(value) = item.get(key) {
            out.insert(key.into(), value.clone());
        }
    }
    if let Some(message) = item.get("messageId") {
        out.insert("messageId".into(), message.clone());
    }
    if milagre_owner_store::jsjson::truthy(item.get("prompt")) {
        out.insert("prompt".into(), item["prompt"].clone());
    }
    if let Some(changed) = item.get("changed") {
        out.insert("changed".into(), changed.clone());
    }
    out
}

fn changed_count(before: &[Value], after: &[Value]) -> i64 {
    let mut count = 0;
    for (index, start) in before.iter().enumerate() {
        let end = after.get(index);
        let mut names: Vec<String> = start["files"]
            .as_object()
            .into_iter()
            .flat_map(|f| f.keys().cloned())
            .collect();
        for name in end
            .and_then(|e| e["files"].as_object())
            .into_iter()
            .flat_map(|f| f.keys())
        {
            if !names.contains(name) {
                names.push(name.clone());
            }
        }
        for name in names {
            if !blocked(Some(start), &name)
                && !blocked(end, &name)
                && !same(
                    &entry_at(Some(&start["files"]), &name),
                    &entry_at(end.map(|e| &e["files"]), &name),
                )
            {
                count += 1;
            }
        }
    }
    count
}

/// What a restore needs to know about the Chat now: its Worktrees (`rootsFor`) and the folders a running Chat holds.
pub struct Guard {
    pub roots: Result<Vec<String>, String>,
    pub busy: Vec<String>,
}

struct Preview {
    ids: Vec<String>,
    chat: String,
    digest: String,
    at: i64,
}

struct Impact {
    files: Vec<Value>,
    excluded: i64,
    targets: HashMap<String, Value>,
    digest: String,
}

pub struct Store {
    directory: PathBuf,
    budget: i64,
    running: HashMap<String, (String, Vec<String>)>,
    previews: Vec<(String, Preview)>,
    stamps: Vec<(String, Map<String, Value>)>,
}

fn names_for(root: &str) -> Result<Vec<String>, String> {
    Ok(git::text(
        root,
        &[
            "ls-files",
            "-z",
            "--cached",
            "--others",
            "--exclude-standard",
        ],
    )?
    .split('\0')
    .filter(|name| !name.is_empty())
    .map(str::to_string)
    .collect())
}

fn realpath(path: &str) -> Result<String, String> {
    std::fs::canonicalize(path)
        .map(|real| real.display().to_string())
        .map_err(|error| io_text(&error, "realpath", Path::new(path)))
}

/// `identity(root)`: the Worktree's path, inode and Git folder, refused when it isn't the real top of its repository.
fn identity(root: &str) -> Result<Value, String> {
    let top = git::text(root, &["rev-parse", "--show-toplevel"])?;
    if realpath(root)? != root || realpath(js_trim(&top))? != root {
        return Err("Checkpoint Worktree identity changed".into());
    }
    let stat = std::fs::metadata(root).map_err(|error| io_text(&error, "stat", Path::new(root)))?;
    let git_dir = git::text(root, &["rev-parse", "--absolute-git-dir"])?;
    Ok(json!({ "root": root, "dev": stat.dev(), "ino": stat.ino(), "gitDir": js_trim(&git_dir) }))
}

impl Store {
    pub fn new(directory: PathBuf) -> Self {
        Self {
            directory,
            budget: files::MAX_TOTAL,
            running: HashMap::new(),
            previews: Vec::new(),
            stamps: Vec::new(),
        }
    }

    fn manifest_path(&self, id: &Value) -> Result<PathBuf, String> {
        let id = valid_id(id).ok_or("Invalid checkpoint")?;
        Ok(self.directory.join(id).join("manifest.json"))
    }

    fn save(&self, item: &Value) -> Result<(), String> {
        use std::io::Write;
        use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
        let file = self.manifest_path(&item["id"])?;
        let folder = file.parent().unwrap();
        std::fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(folder)
            .map_err(|error| io_text(&error, "mkdir", folder))?;
        let temp = folder.join(format!("manifest.json.{}", random_uuid()));
        let result = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&temp)
            .and_then(|mut out| out.write_all(text(item).as_bytes()))
            .and_then(|()| std::fs::rename(&temp, &file))
            .map_err(|error| io_text(&error, "open", &temp));
        let _ = std::fs::remove_file(&temp);
        result
    }

    fn read_manifest(path: &Path) -> Result<Value, String> {
        let bytes = std::fs::read(path).map_err(|error| io_text(&error, "open", path))?;
        serde_json::from_slice(&bytes).map_err(|error| error.to_string())
    }

    fn load(&self, chat: &str, id: &Value) -> Result<Value, String> {
        let item = Self::read_manifest(&self.manifest_path(id)?)?;
        if item["chatId"] != chat || item["version"] != 1 {
            return Err("Checkpoint does not belong to this Chat".into());
        }
        Ok(item)
    }

    /// `readManifests`: this Chat's checkpoints, newest first.
    fn items(&self, chat: &str) -> Result<Vec<Value>, String> {
        let names = match std::fs::read_dir(&self.directory) {
            Ok(entries) => entries
                .filter_map(|entry| entry.ok())
                .map(|entry| entry.file_name().to_string_lossy().into_owned())
                .collect::<Vec<_>>(),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            Err(error) => return Err(io_text(&error, "scandir", &self.directory)),
        };
        let mut items = Vec::new();
        for id in utf16_sorted(names) {
            if valid_id(&json!(id)).is_none() {
                continue;
            }
            let item = Self::read_manifest(&self.directory.join(&id).join("manifest.json"))?;
            if item["chatId"] == chat {
                items.push(item);
            }
        }
        items.sort_by_key(|item| std::cmp::Reverse(item["createdAt"].as_i64().unwrap_or(0)));
        Ok(items)
    }

    fn blobs(&self) -> PathBuf {
        self.directory.join("blobs")
    }

    /// `snapshot(roots, only)`: every Worktree's files now (only the named ones with `only`), contents kept as blobs.
    fn snapshot(
        &mut self,
        roots: &[String],
        only: Option<&[Vec<String>]>,
    ) -> Result<(Vec<Value>, i64), String> {
        let (mut out, mut excluded, mut total) = (Vec::new(), 0, 0);
        let blobs = self.blobs();
        for (index, root) in roots.iter().enumerate() {
            let id = identity(root)?;
            let key = text(&json!([id["root"], id["dev"], id["ino"], id["gitDir"]]));
            let names = utf16_sorted(match only {
                Some(only) => only[index].clone(),
                None => names_for(root)?,
            });
            let known = self
                .stamps
                .iter()
                .find(|(k, _)| *k == key)
                .map(|(_, stamps)| stamps);
            let captured = files::capture(
                root,
                &id,
                &names,
                self.budget - total,
                Some(files::Scan {
                    blobs: &blobs,
                    known,
                }),
            )
            .map_err(Failure::text)?;
            if !same(&id, &identity(root)?) {
                return Err("Worktree changed during checkpoint capture".into());
            }
            if only.is_none() {
                self.stamps.retain(|(k, _)| *k != key);
                self.stamps.push((key, captured.stamps));
                if self.stamps.len() > 32 {
                    self.stamps.remove(0);
                }
            }
            total += captured.total;
            excluded += captured.blocked.len() as i64;
            out.push(
                json!({ "identity": id, "files": captured.files, "blocked": captured.blocked }),
            );
        }
        Ok((out, excluded))
    }

    fn idle(&self, roots: &[String], guard: &Guard) -> Result<(), String> {
        if self
            .running
            .values()
            .any(|(_, task)| task.iter().any(|root| roots.contains(root)))
        {
            return Err("Wait for running tasks to finish before restoring".into());
        }
        if guard.busy.iter().any(|root| roots.contains(root)) {
            return Err(
                "A Chat is still running in this folder. Undo files once it finishes.".into(),
            );
        }
        Ok(())
    }

    /// `impact(items)`: each file the tasks changed that differs from before the first of them, and whether it was
    /// edited after the last.
    fn impact(
        &self,
        items: &[Value],
        while_others_run: bool,
        guard: &Guard,
    ) -> Result<Impact, String> {
        let first = snapshots(&items[0], "before");
        let roots: Vec<String> = first.iter().map(root_of).collect();
        let current = guard.roots.clone()?;
        if text(&json!(utf16_sorted(current))) != text(&json!(utf16_sorted(roots.clone()))) {
            return Err("The checkpoint belongs to a different Worktree".into());
        }
        if !while_others_run {
            self.idle(&roots, guard)?;
        }
        let (mut out, mut states, mut targets) = (Vec::new(), Vec::new(), HashMap::new());
        let mut excluded = items
            .iter()
            .filter_map(|item| item["excluded"].as_i64())
            .max()
            .unwrap_or(0);
        for (index, before) in first.iter().enumerate() {
            let root = root_of(before);
            if !same(&before["identity"], &identity(&root)?) {
                return Err("Checkpoint Worktree identity changed".into());
            }
            let ends: Vec<Option<&Value>> =
                items.iter().map(|item| item["after"].get(index)).collect();
            let mut names = Vec::new();
            for (item, end) in items.iter().zip(&ends) {
                for files in [
                    item["before"][index]["files"].as_object(),
                    end.and_then(|e| e["files"].as_object()),
                ]
                .into_iter()
                .flatten()
                {
                    names.extend(files.keys().cloned());
                }
            }
            if ends.iter().any(Option::is_none) {
                names.extend(names_for(&root)?);
            }
            let mut changers: Vec<(String, Vec<usize>)> = Vec::new();
            for name in utf16_sorted(names) {
                let touched: Vec<usize> = (0..items.len())
                    .filter(|i| {
                        let start = &items[*i]["before"][index];
                        !blocked(Some(start), &name)
                            && !blocked(ends[*i], &name)
                            && ends[*i].is_none_or(|end| {
                                !same(
                                    &entry_at(Some(&start["files"]), &name),
                                    &entry_at(Some(&end["files"]), &name),
                                )
                            })
                    })
                    .collect();
                if !touched.is_empty() {
                    changers.push((name, touched));
                }
            }
            let candidates: Vec<String> = changers.iter().map(|(name, _)| name.clone()).collect();
            let now = files::capture(&root, &before["identity"], &candidates, self.budget, None)
                .map_err(Failure::text)?;
            states.push(json!({ "identity": before["identity"], "patterns": now.patterns }));
            let current = Value::Object(now.files);
            for (name, touched) in changers {
                if now.blocked.contains(&name) {
                    excluded += 1;
                    states.push(json!({ "index": index, "name": name, "blocked": true }));
                    continue;
                }
                let last = ends[*touched.last().unwrap()];
                let original = entry_at(Some(&items[touched[0]]["before"][index]["files"]), &name);
                let present = entry_at(Some(&current), &name);
                if same(&original, &present) {
                    continue;
                }
                let key = format!("{index}:{name}");
                let action = match (original.is_null(), present.is_null()) {
                    (false, false) => "replace",
                    (false, true) => "create",
                    (true, _) => "delete",
                };
                let conflict =
                    last.is_none_or(|last| !same(&present, &entry_at(Some(&last["files"]), &name)));
                out.push(json!({ "key": key, "path": name, "worktree": root, "action": action, "conflict": conflict }));
                targets.insert(key.clone(), original);
                states.push(json!({ "key": key, "entry": present }));
            }
        }
        Ok(Impact {
            files: out,
            excluded,
            targets,
            digest: sha256(text(&Value::Array(states)).as_bytes()),
        })
    }

    fn remember(&mut self, chat: &str, ids: Vec<String>, digest: String) -> String {
        let at = now();
        self.previews
            .retain(|(_, p)| at - p.at <= PREVIEW_MS && p.chat != chat);
        if self.previews.len() >= 100 {
            self.previews.remove(0);
        }
        let token = random_uuid();
        self.previews.push((
            token.clone(),
            Preview {
                ids,
                chat: chat.into(),
                digest,
                at,
            },
        ));
        token
    }

    /// `begin`: the files before a task, saved as an open checkpoint until `finish`.
    pub fn begin(
        &mut self,
        chat: &str,
        roots: &[String],
        permission_mode: Option<&Value>,
        message: Option<&Value>,
        prompt: Option<&Value>,
    ) -> Result<Value, String> {
        if let Some((id, _)) = self.running.get(chat) {
            return Ok(Value::Object(summary(&self.load(chat, &json!(id))?)));
        }
        let mut unique: Vec<String> = Vec::new();
        for root in roots {
            if !unique.contains(root) {
                unique.push(root.clone());
            }
        }
        let (before, excluded) = self.snapshot(&unique, None)?;
        let mode = match permission_mode {
            None | Some(Value::Null) => json!("ask"),
            Some(mode) => mode.clone(),
        };
        let mut item = json!({
            "version": 1,
            "id": random_uuid(),
            "chatId": chat,
            "permissionMode": mode,
            "kind": "task",
            "createdAt": now(),
            "before": before,
            "excluded": excluded,
        });
        if let Some(message) = message.filter(|m| m.as_i64().is_some_and(|n| n.abs() < (1 << 53))) {
            item["messageId"] = message.clone();
        }
        if let Some(prompt) = prompt
            .and_then(Value::as_str)
            .map(js_trim)
            .filter(|p| !p.is_empty())
        {
            let units: Vec<u16> = prompt.encode_utf16().take(300).collect();
            item["prompt"] = json!(String::from_utf16_lossy(&units));
        }
        self.save(&item)?;
        self.running
            .insert(chat.into(), (item["id"].as_str().unwrap().into(), unique));
        Ok(Value::Object(summary(&item)))
    }

    /// `finish`: the files after the Chat's open task, and how many it changed.
    pub fn finish(&mut self, chat: &str) -> Result<Option<i64>, String> {
        let Some((id, roots)) = self.running.remove(chat) else {
            return Ok(None);
        };
        let mut item = self.load(chat, &json!(id))?;
        let (after, excluded) = self.snapshot(&roots, None)?;
        let changed = changed_count(&snapshots(&item, "before"), &after);
        item["after"] = json!(after);
        item["completedAt"] = json!(now());
        item["excluded"] = json!(item["excluded"].as_i64().unwrap_or(0).max(excluded));
        item["changed"] = json!(changed);
        self.save(&item)?;
        Ok(Some(changed))
    }

    /// `discard`: the checkpoint begun for `message` removed with its folder, as for an aborted usage-limit
    /// continuation whose message is gone.
    pub fn discard(&mut self, chat: &str, message: &Value) -> Result<bool, String> {
        use milagre_owner_store::jsjson;
        let undefined = jsjson::undefined();
        let Some(item) = self.items(chat)?.into_iter().find(|item| {
            jsjson::strict_equals(item.get("messageId").unwrap_or(&undefined), message)
        }) else {
            return Ok(false);
        };
        let folder = self.manifest_path(&item["id"])?;
        let folder = folder.parent().unwrap();
        match std::fs::remove_dir_all(folder) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                return Err(io_text(&error, "rm", folder));
            }
            _ => {}
        }
        if self
            .running
            .get(chat)
            .is_some_and(|(id, _)| item["id"].as_str() == Some(id))
        {
            self.running.remove(chat);
        }
        Ok(true)
    }

    pub fn list(&self, chat: &str) -> Result<Value, String> {
        Ok(Value::Array(
            self.items(chat)?
                .iter()
                .map(|item| Value::Object(summary(item)))
                .collect(),
        ))
    }

    pub fn preview(&mut self, chat: &str, id: &Value, guard: &Guard) -> Result<Value, String> {
        let item = self.load(chat, id)?;
        let result = self.impact(std::slice::from_ref(&item), false, guard)?;
        let mut out = summary(&item);
        out.insert(
            "token".into(),
            json!(self.remember(chat, vec![id.as_str().unwrap().into()], result.digest)),
        );
        out.insert("files".into(), json!(result.files));
        out.insert("excluded".into(), json!(result.excluded));
        Ok(Value::Object(out))
    }

    /// `rewind`: every task from a message on, undone together (what editing that message would also undo).
    pub fn rewind(
        &mut self,
        chat: &str,
        message: i64,
        roots: &[String],
        guard: &Guard,
    ) -> Result<Value, String> {
        let mut unique: Vec<String> = Vec::new();
        for root in roots {
            if !unique.contains(root) {
                unique.push(root.clone());
            }
        }
        let mut items: Vec<Value> = self
            .items(chat)?
            .into_iter()
            .filter(|item| {
                item["kind"] == "task"
                    && item["messageId"]
                        .as_f64()
                        .is_some_and(|m| m >= message as f64)
                    && snapshots(item, "before")
                        .iter()
                        .map(root_of)
                        .collect::<Vec<_>>()
                        == unique
            })
            .collect();
        items.reverse();
        if items.is_empty() {
            return Ok(Value::Null);
        }
        let ids: Vec<String> = items
            .iter()
            .map(|item| item["id"].as_str().unwrap_or("").to_string())
            .collect();
        let result = self.impact(&items, true, guard)?;
        let revision = sha256(text(&json!([ids, result.digest])).as_bytes());
        let token = self.remember(chat, ids, result.digest);
        let mut out = summary(&items[0]);
        out.insert("tasks".into(), json!(items.len()));
        out.insert("revision".into(), json!(revision));
        out.insert("token".into(), json!(token));
        out.insert("files".into(), json!(result.files));
        out.insert("excluded".into(), json!(result.excluded));
        Ok(Value::Object(out))
    }

    /// `restore`: the previewed files put back as each decision says, after saving a recovery checkpoint of them.
    pub fn restore(&mut self, chat: &str, request: &Value, guard: &Guard) -> Result<Value, String> {
        if request["approved"] != true {
            return Err("Confirm the restore after reviewing its preview".into());
        }
        let token = request["token"].as_str().unwrap_or("");
        let Some(preview) = self
            .previews
            .iter()
            .find(|(t, p)| t == token && p.chat == chat && now() - p.at <= PREVIEW_MS)
            .map(|(_, p)| (p.ids.clone(), p.digest.clone()))
        else {
            return Err("Preview again before restoring".into());
        };
        let (ids, digest) = preview;
        let items = ids
            .iter()
            .map(|id| self.load(chat, &json!(id)))
            .collect::<Result<Vec<_>, _>>()?;
        let item = &items[0];
        let current = self.impact(&items, false, guard)?;
        if current.digest != digest {
            self.previews.retain(|(t, _)| t != token);
            return Err("Files changed. Preview again before restoring".into());
        }
        let choices = &request["decisions"];
        let keys: Vec<String> = match choices {
            Value::Object(map) => map.keys().cloned().collect(),
            Value::Array(list) => (0..list.len()).map(|i| i.to_string()).collect(),
            Value::String(s) => (0..s.encode_utf16().count())
                .map(|i| i.to_string())
                .collect(),
            _ => Vec::new(),
        };
        let choice = |key: &str| {
            choices
                .as_object()
                .and_then(|map| map.get(key))
                .and_then(Value::as_str)
        };
        let key_of = |file: &Value| file["key"].as_str().unwrap_or("").to_string();
        if !milagre_owner_store::jsjson::truthy(Some(choices))
            || current
                .files
                .iter()
                .any(|file| !matches!(choice(&key_of(file)), Some("keep" | "restore")))
            || keys
                .iter()
                .any(|key| !current.files.iter().any(|file| key_of(file) == *key))
        {
            return Err("Resolve every file with a keep or restore decision".into());
        }
        self.previews.retain(|(t, _)| t != token);
        let selected: Vec<&Value> = current
            .files
            .iter()
            .filter(|file| choice(&key_of(file)) == Some("restore"))
            .collect();
        let mut outcome = json!({
            "checkpointId": item["id"],
            "kept": current.files.len() - selected.len(),
            "redo": item["kind"] == "recovery",
        });
        if selected.is_empty() {
            outcome["restored"] = json!(0);
            outcome["recoveryId"] = Value::Null;
            return Ok(outcome);
        }
        let before = snapshots(item, "before");
        let roots: Vec<String> = before.iter().map(root_of).collect();
        let index_of = |file: &Value| {
            key_of(file)
                .split_once(':')
                .map_or(0, |(i, _)| i.parse::<usize>().unwrap_or(0))
        };
        let only: Vec<Vec<String>> = (0..before.len())
            .map(|index| {
                selected
                    .iter()
                    .filter(|file| index_of(file) == index)
                    .map(|file| file["path"].as_str().unwrap_or("").to_string())
                    .collect()
            })
            .collect();
        let (captured, excluded) = self.snapshot(&roots, Some(&only))?;
        let mut recovery = json!({
            "version": 1,
            "id": random_uuid(),
            "chatId": chat,
            "createdAt": now(),
            "completedAt": now(),
            "kind": "recovery",
            "permissionMode": item["permissionMode"],
            "excluded": excluded,
            "before": captured,
            "after": captured,
            "changed": selected.len(),
        });
        if let Some(message) = item.get("messageId") {
            recovery["messageId"] = message.clone();
        }
        if milagre_owner_store::jsjson::truthy(item.get("prompt")) {
            recovery["prompt"] = item["prompt"].clone();
        }
        for file in &selected {
            let index = index_of(file);
            let path = file["path"].as_str().unwrap_or("");
            let original = &current.targets[&key_of(file)];
            let files = &mut recovery["after"][index]["files"];
            if original.is_null() {
                if let Some(map) = files.as_object_mut() {
                    map.shift_remove(path);
                }
            } else {
                files[path] = original.clone();
                reorder(files);
            }
        }
        self.save(&recovery)?;
        if self.impact(&items, false, guard)?.digest != digest {
            return Err("Files changed. Preview again before restoring".into());
        }
        let blobs = self.blobs();
        let mut restored = 0;
        for (index, snapshot) in before.iter().enumerate() {
            let group: Vec<files::Change> = selected
                .iter()
                .filter(|file| index_of(file) == index)
                .map(|file| {
                    let path = file["path"].as_str().unwrap_or("").to_string();
                    let expected = entry_at(Some(&captured[index]["files"]), &path);
                    let target = current.targets[&key_of(file)].clone();
                    files::Change {
                        expected: (!expected.is_null()).then_some(expected),
                        target: (!target.is_null()).then_some(target),
                        path,
                    }
                })
                .collect();
            if group.is_empty() {
                continue;
            }
            match files::apply(&root_of(snapshot), &snapshot["identity"], &blobs, &group) {
                Ok(count) => restored += count,
                Err((error, partial)) => {
                    return Err(format!(
                        "{}. Recovery checkpoint saved ({}); {} files restored. A failed file may be partially written; use the recovery checkpoint.",
                        error.text(),
                        recovery["id"].as_str().unwrap_or(""),
                        restored + partial
                    ))
                }
            }
        }
        outcome["restored"] = json!(restored);
        outcome["recoveryId"] = recovery["id"].clone();
        Ok(outcome)
    }
}
