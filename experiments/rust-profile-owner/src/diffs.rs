//! diff-refresh.cjs `DiffRefresher` and diffstat.cjs `readDiffStat`: each Worktree's `diff` line counts, read off the
//! profile lock 1.2 s after a Chat's last file-changing step or turn end, on a Project's first read, when a client
//! focuses a Project or opens a Chat (at most once per five seconds each), and on `worktree:refresh-diffs`.
use super::*;
use crate::checkpoints::git;
use milagre_owner_store::{
    agent_runs::{is_turn_end, project_of_key, session_of_key},
    chat_host::Notice,
};
use std::sync::{atomic::AtomicBool, atomic::Ordering, Condvar};

const EDIT_DEBOUNCE_MS: i64 = 1200;
const FOCUS_THROTTLE_MS: i64 = 5000;
const READS: usize = 4;
const BASE_TTL: Duration = Duration::from_secs(5 * 60);
const UNTRACKED_FILE_LIMIT: usize = 500;
const UNTRACKED_SIZE_LIMIT: u64 = 1024 * 1024;
const FILE_STEP_KINDS: [&str; 3] = ["edit", "shell", "other"];
const PATHSPEC: [&str; 3] = ["--", ".", ":(exclude).milagre"];

/// A chat base's ref and when it was read.
type Base = (Option<String>, Instant);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Stat {
    added: u64,
    removed: u64,
}

struct Counted {
    size: u64,
    modified: Option<SystemTime>,
    lines: u64,
}

/// One refresh: a Project's Worktrees as the state had them, `(id, worktree)`.
struct Job {
    project: PathBuf,
    worktrees: Vec<(String, Value)>,
}

#[derive(Default)]
struct Schedule {
    due: HashMap<String, i64>,
    steps: HashMap<String, HashMap<String, Option<Value>>>,
}

#[derive(Default)]
pub(crate) struct Diffs {
    schedule: Mutex<Schedule>,
    active: Mutex<usize>,
    freed: Condvar,
    bases: Mutex<HashMap<(String, String), Base>>,
    untracked: Mutex<HashMap<String, HashMap<String, Counted>>>,
    last_focus: Mutex<HashMap<String, i64>>,
    closed: AtomicBool,
}

fn id_key(value: Option<&Value>) -> String {
    value.map_or_else(|| "undefined".into(), Value::to_string)
}

impl Diffs {
    /// `observe`: a step that may change files, or a turn end, (re)starts the Chat's debounce.
    pub(crate) fn observe(&self, chat: &str, event: &Value, now: i64) {
        if self.closed.load(Ordering::SeqCst) {
            return;
        }
        let mut schedule = locked(&self.schedule);
        let kind = event.get("type").and_then(Value::as_str);
        if kind == Some("step-started") && jsjson::truthy(event.get("step")) {
            let step = &event["step"];
            schedule
                .steps
                .entry(chat.to_owned())
                .or_default()
                .insert(id_key(step.get("id")), step.get("kind").cloned());
        }
        if kind == Some("step-completed") {
            let started = schedule
                .steps
                .get_mut(chat)
                .and_then(|kinds| kinds.remove(&id_key(event.get("id"))))
                .flatten();
            if started.is_some_and(|kind| {
                !kind
                    .as_str()
                    .is_some_and(|kind| FILE_STEP_KINDS.contains(&kind))
            }) {
                return;
            }
        }
        let ended = is_turn_end(event);
        if ended {
            schedule.steps.remove(chat);
        }
        if kind != Some("step-completed") && !ended {
            return;
        }
        schedule.due.insert(chat.to_owned(), now + EDIT_DEBOUNCE_MS);
    }

    /// The Chats whose debounce ran out by `now`.
    fn due(&self, now: i64) -> Vec<String> {
        let mut schedule = locked(&self.schedule);
        let due: Vec<String> = schedule
            .due
            .iter()
            .filter(|(_, at)| **at <= now)
            .map(|(chat, _)| chat.clone())
            .collect();
        for chat in &due {
            schedule.due.remove(chat);
        }
        due
    }

    /// `lastFocus`: whether `key` (a Project, or a Project and Worktree) last refreshed five seconds or more before
    /// `now`, marking it refreshed now when it did.
    fn claim_focus(&self, key: &str, now: i64) -> bool {
        let mut last = locked(&self.last_focus);
        if last.get(key).is_some_and(|at| now - at < FOCUS_THROTTLE_MS) {
            return false;
        }
        last.insert(key.to_owned(), now);
        true
    }

    pub(crate) fn close(&self) {
        self.closed.store(true, Ordering::SeqCst);
        *locked(&self.schedule) = Schedule::default();
        self.freed.notify_all();
    }

    /// `read`: at most four Worktrees are read at once.
    fn read(&self, worktree: &Value) -> Option<Stat> {
        if self.closed.load(Ordering::SeqCst) || !jsjson::truthy(Some(worktree)) {
            return None;
        }
        {
            let mut active = locked(&self.active);
            while *active >= READS {
                active = self
                    .freed
                    .wait(active)
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                if self.closed.load(Ordering::SeqCst) {
                    return None;
                }
            }
            *active += 1;
        }
        let stat = worktree["path"]
            .as_str()
            .and_then(|cwd| self.read_diff_stat(cwd, worktree.get("base")));
        *locked(&self.active) -= 1;
        self.freed.notify_one();
        stat
    }

    /// diffstat.cjs `readDiffStat`: lines added and removed since the Worktree's base, untracked files' lines added.
    pub(crate) fn read_diff_stat(&self, cwd: &str, base: Option<&Value>) -> Option<Stat> {
        let reference = self.cached_base(cwd, base);
        let merge_base = match reference.as_deref() {
            None | Some("HEAD") => "HEAD".to_string(),
            Some(reference) => git::text(cwd, &["merge-base", reference, "HEAD"])
                .ok()?
                .trim()
                .to_string(),
        };
        let mut args = vec![
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--numstat",
            &merge_base,
        ];
        args.extend(PATHSPEC);
        let (added, removed) = sum_numstat(&git::text(cwd, &args).ok()?);
        Some(Stat {
            added: added + self.untracked_lines(cwd)?,
            removed,
        })
    }

    /// `cachedDiffBase`: the chat base's ref, kept five minutes per Worktree and recorded base.
    fn cached_base(&self, cwd: &str, base: Option<&Value>) -> Option<String> {
        let recorded = base.and_then(Value::as_str).filter(|base| !base.is_empty());
        let key = (cwd.to_owned(), recorded.unwrap_or_default().to_owned());
        if let Some((reference, at)) = locked(&self.bases).get(&key) {
            if at.elapsed() < BASE_TTL {
                return reference.clone();
            }
        }
        let reference = chat_base(cwd, recorded);
        let mut bases = locked(&self.bases);
        if bases.len() >= 200 && !bases.contains_key(&key) {
            if let Some(oldest) = bases
                .iter()
                .min_by_key(|(_, (_, at))| *at)
                .map(|(key, _)| key.clone())
            {
                bases.remove(&oldest);
            }
        }
        bases.insert(key, (reference.clone(), Instant::now()));
        reference
    }

    /// `untrackedLines`: the lines of the first 500 untracked files, a file's count kept while its size and mtime are.
    fn untracked_lines(&self, cwd: &str) -> Option<u64> {
        let mut args = vec!["ls-files", "--others", "--exclude-standard", "-z"];
        args.extend(PATHSPEC);
        let listed = git::text(cwd, &args).ok()?;
        let files = listed
            .split('\0')
            .filter(|file| !file.is_empty())
            .take(UNTRACKED_FILE_LIMIT);
        let mut caches = locked(&self.untracked);
        let known = caches.remove(cwd);
        let mut counted = HashMap::new();
        let mut lines = 0;
        for file in files {
            let full = Path::new(cwd).join(file);
            let stat = std::fs::metadata(&full).ok();
            let (size, modified) = stat
                .as_ref()
                .map_or((0, None), |stat| (stat.len(), stat.modified().ok()));
            let entry = match known.as_ref().and_then(|known| known.get(file)) {
                Some(before)
                    if stat.is_some() && before.size == size && before.modified == modified =>
                {
                    Counted {
                        size,
                        modified,
                        lines: before.lines,
                    }
                }
                _ => Counted {
                    size,
                    modified,
                    lines: file_line_count(&full),
                },
            };
            lines += entry.lines;
            counted.insert(file.to_owned(), entry);
        }
        if known.is_none() && caches.len() >= 200 {
            if let Some(any) = caches.keys().next().cloned() {
                caches.remove(&any);
            }
        }
        caches.insert(cwd.to_owned(), counted);
        Some(lines)
    }
}

fn sum_numstat(output: &str) -> (u64, u64) {
    let number = |field: Option<&str>| {
        field
            .filter(|field| !field.is_empty() && field.bytes().all(|byte| byte.is_ascii_digit()))
            .and_then(|field| field.parse::<u64>().ok())
            .unwrap_or(0)
    };
    output.split('\n').fold((0, 0), |(added, removed), line| {
        let mut fields = line.split('\t');
        (
            added + number(fields.next()),
            removed + number(fields.next()),
        )
    })
}

/// `fileLineCount`: 0 for anything but a non-empty text file of at most 1 MiB.
fn file_line_count(path: &Path) -> u64 {
    let Ok(stat) = std::fs::metadata(path) else {
        return 0;
    };
    if !stat.is_file() || stat.len() == 0 || stat.len() > UNTRACKED_SIZE_LIMIT {
        return 0;
    }
    let Ok(contents) = std::fs::read(path) else {
        return 0;
    };
    if contents.contains(&0) {
        return 0;
    }
    let breaks = contents.iter().filter(|byte| **byte == b'\n').count() as u64;
    breaks + 1 - u64::from(contents.ends_with(b"\n"))
}

/// git/client.cjs `out`: trimmed stdout of a successful read.
fn out(cwd: &str, args: &[&str]) -> Option<String> {
    git::text(cwd, args)
        .ok()
        .map(|text| text.trim().to_string())
}

fn ref_exists(cwd: &str, reference: &str) -> bool {
    let commit = format!("{reference}^{{commit}}");
    git::text(
        cwd,
        &[
            "rev-parse",
            "--verify",
            "--quiet",
            "--end-of-options",
            &commit,
        ],
    )
    .is_ok()
}

/// git/client.cjs `chatBase(cwd, recorded).ref`.
fn chat_base(cwd: &str, recorded: Option<&str>) -> Option<String> {
    let created = match recorded {
        Some(recorded) => Some(recorded.to_owned()),
        None => created_from(cwd),
    };
    resolve_base(cwd, created.as_deref())
}

/// git/client.cjs `resolveBase(cwd, recorded).ref`.
fn resolve_base(cwd: &str, recorded: Option<&str>) -> Option<String> {
    if let Some(recorded) = recorded
        .filter(|recorded| !recorded.is_empty() && !recorded.starts_with('-'))
        .filter(|recorded| ref_exists(cwd, recorded))
    {
        let full = out(cwd, &["rev-parse", "--symbolic-full-name", recorded]).unwrap_or_default();
        let name = full
            .strip_prefix("refs/heads/")
            .or_else(|| {
                full.strip_prefix("refs/remotes/")
                    .and_then(|rest| rest.split_once('/'))
                    .map(|(_, name)| name)
            })
            .filter(|name| !name.is_empty());
        if let Some(name) = name {
            if full.starts_with("refs/heads/") {
                let upstream = out(cwd, &["for-each-ref", "--format=%(upstream)", &full])
                    .filter(|upstream| !upstream.is_empty())
                    .unwrap_or_else(|| format!("refs/remotes/origin/{name}"));
                if upstream.starts_with("refs/remotes/")
                    && ref_exists(cwd, &upstream)
                    && git::text(
                        cwd,
                        &[
                            "merge-base",
                            "--is-ancestor",
                            "--end-of-options",
                            &upstream,
                            &full,
                        ],
                    )
                    .is_err()
                {
                    return Some(upstream);
                }
            }
            return Some(recorded.to_owned());
        }
    }
    let remote_head = out(
        cwd,
        &["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"],
    )
    .map(|head| {
        head.strip_prefix("refs/remotes/origin/")
            .map_or(head.clone(), str::to_owned)
    })
    .filter(|name| !name.is_empty());
    let name = remote_head.unwrap_or_else(|| {
        if ref_exists(cwd, "refs/heads/main") || ref_exists(cwd, "refs/remotes/origin/main") {
            "main".into()
        } else if ref_exists(cwd, "refs/heads/master")
            || ref_exists(cwd, "refs/remotes/origin/master")
        {
            "master".into()
        } else {
            "main".into()
        }
    });
    [
        format!("refs/remotes/origin/{name}"),
        format!("refs/heads/{name}"),
    ]
    .into_iter()
    .find(|reference| ref_exists(cwd, reference))
}

/// git/client.cjs `createdFrom`: what the current branch's reflog says it was created from, unless that is itself.
fn created_from(cwd: &str) -> Option<String> {
    let branch = out(cwd, &["symbolic-ref", "--quiet", "HEAD"])?;
    let name = branch.strip_prefix("refs/heads/")?;
    let entries = out(
        cwd,
        &[
            "log",
            "--walk-reflogs",
            "--format=%gs",
            "--end-of-options",
            &branch,
        ],
    )?;
    let from = entries
        .split('\n')
        .next_back()?
        .strip_prefix("branch: Created from ")?;
    if from.is_empty()
        || from == "HEAD"
        || ((7..=64).contains(&from.len()) && from.bytes().all(|byte| byte.is_ascii_hexdigit()))
    {
        return None;
    }
    let short = from
        .strip_prefix("refs/remotes/")
        .unwrap_or(from)
        .split_once('/')
        .map(|(_, rest)| rest);
    (short != Some(name) && from != name).then(|| from.to_owned())
}

/// diff-refresh.cjs `worktreesWithChats`: the Worktrees of the Chats still shown that have messages.
fn worktrees_with_chats<'a>(
    all: Option<&Map<String, Value>>,
    messages: impl IntoIterator<Item = &'a Value>,
) -> Vec<String> {
    let sessions: Vec<&Value> = all
        .into_iter()
        .flat_map(|sessions| sessions.values())
        .filter(|session| {
            !jsjson::truthy(session.get("archived"))
                && session["routine"].get("hidden") != Some(&Value::Bool(true))
        })
        .collect();
    let mut ids: Vec<String> = Vec::new();
    let mut add = |id: Option<&Value>| {
        if let Some(id) = id {
            let key = jsjson::property_key(Some(id));
            if !ids.contains(&key) {
                ids.push(key);
            }
        }
    };
    if sessions
        .iter()
        .all(|session| jsjson::truthy(session.get("summary")))
    {
        for session in sessions {
            if session["summary"]["count"]
                .as_f64()
                .is_some_and(|count| count > 0.0)
            {
                add(session.get("worktree_id"));
            }
        }
        return ids;
    }
    let open: HashSet<String> = sessions
        .iter()
        .map(|session| jsjson::property_key(session.get("id")))
        .collect();
    for message in messages {
        let session = jsjson::property_key(message.get("session_id"));
        if open.contains(&session) {
            add(all
                .and_then(|all| all.get(&session))
                .and_then(|chat| chat.get("worktree_id")));
        }
    }
    ids
}

/// project-edits.mjs `withDiffStats`: None when every count is already what was read.
fn with_diff_stats(state: &ProjectState, stats: &[(String, Option<Stat>)]) -> Option<ProjectState> {
    let mut worktrees = state.rest.get("worktrees")?.as_object()?.clone();
    let mut changed = false;
    for (id, stat) in stats {
        let (Some(worktree), Some(stat)) = (worktrees.get_mut(id), stat) else {
            continue;
        };
        let Some(worktree) = worktree.as_object_mut() else {
            continue;
        };
        let diff = worktree.get("diff");
        if diff.and_then(|diff| diff.get("added")) == Some(&json!(stat.added))
            && diff.and_then(|diff| diff.get("removed")) == Some(&json!(stat.removed))
        {
            continue;
        }
        worktree.insert(
            "diff".into(),
            json!({"added": stat.added, "removed": stat.removed}),
        );
        changed = true;
    }
    if !changed {
        return None;
    }
    let mut next = state.clone();
    Arc::make_mut(&mut next.rest).insert("worktrees".into(), Value::Object(worktrees));
    Some(next)
}

impl Profile {
    /// `refreshChat` for every Chat whose debounce ran out: its Worktree as the state has it now.
    pub(super) fn refresh_due_diffs(&self, core: &mut Core, now: i64) {
        for chat in self.diffs.due(now) {
            let project = PathBuf::from(project_of_key(&chat));
            if !core.host.is_project_ready(&project) {
                continue;
            }
            let Ok(state) = core.host.states.get(&project) else {
                continue;
            };
            let session = session_of_key(&chat).map(|session| session.to_string());
            let Some(id) = session.and_then(|session| {
                state
                    .rest
                    .get("sessions")?
                    .get(&session)?
                    .get("worktree_id")
                    .cloned()
            }) else {
                continue;
            };
            let id = jsjson::property_key(Some(&id));
            let worktree = state
                .rest
                .get("worktrees")
                .and_then(|worktrees| worktrees.get(&id))
                .cloned()
                .unwrap_or(Value::Null);
            self.refresh_diffs(Job {
                project,
                worktrees: vec![(id, worktree)],
            });
        }
    }

    /// runtime.cjs `readProject`'s first read: `diffs.refresh(projectPath)` for the Worktrees with Chats.
    pub(super) fn refresh_diffs_on_first_read(&self, core: &mut Core, path: &str, state: &Value) {
        if !core.chats_enabled || !core.diffs_read.insert(PathBuf::from(path)) {
            return;
        }
        let ids = worktrees_with_chats(
            state["sessions"].as_object(),
            state["messages"].as_array().into_iter().flatten(),
        );
        self.refresh_shown_worktrees(path, state["worktrees"].as_object(), ids);
    }

    /// `refresh(projectPath)` without ids: the Worktrees with Chats, each marked refreshed for `refreshOpened`.
    fn refresh_shown_worktrees(
        &self,
        path: &str,
        worktrees: Option<&Map<String, Value>>,
        ids: Vec<String>,
    ) {
        let now = now_ms();
        for id in &ids {
            locked(&self.diffs.last_focus).insert(format!("{path}\0{id}"), now);
        }
        self.refresh_diffs(job(path, worktrees, ids));
    }

    /// runtime.cjs `focused(view)`, diff-refresh.cjs `focused`: the focused client's Project, once per five seconds.
    pub(super) fn refresh_diffs_on_focus(&self, core: &mut Core, path: Option<&str>) {
        let Some(path) = path else {
            return;
        };
        let project = PathBuf::from(path);
        if !core.chats_enabled
            || self.diffs.closed.load(Ordering::SeqCst)
            || !core.host.states.has(&project)
            || !self.diffs.claim_focus(path, now_ms())
        {
            return;
        }
        let Ok(state) = core.host.states.get(&project) else {
            return;
        };
        let ids = worktrees_with_chats(
            state.sessions(),
            state.message_list().iter().map(|message| message.value()),
        );
        let worktrees = state.rest.get("worktrees").and_then(Value::as_object);
        self.refresh_shown_worktrees(path, worktrees, ids);
    }

    /// runtime.cjs `chatOpened`, diff-refresh.cjs `focusedChat`: the opened Chat's Worktree, once per five seconds.
    pub(super) fn refresh_diffs_on_chat_open(&self, core: &mut Core, chat: Option<&str>) {
        let Some(chat) = chat else {
            return;
        };
        let path = project_of_key(chat);
        let project = PathBuf::from(path);
        if !core.chats_enabled
            || self.diffs.closed.load(Ordering::SeqCst)
            || !core.host.states.has(&project)
        {
            return;
        }
        let Ok(state) = core.host.states.get(&project) else {
            return;
        };
        let Some(id) = session_of_key(chat).and_then(|session| {
            state
                .sessions()?
                .get(&session.to_string())?
                .get("worktree_id")
        }) else {
            return;
        };
        let id = jsjson::property_key(Some(id));
        if !self.diffs.claim_focus(&format!("{path}\0{id}"), now_ms()) {
            return;
        }
        let worktrees = state.rest.get("worktrees").and_then(Value::as_object);
        self.refresh_diffs(job(path, worktrees, vec![id]));
    }

    /// worktrees.cjs `worktree:refresh-diffs`: the named Worktrees of a Project open here, answered once the counts
    /// are in. Ids that aren't integers are left out; anything else that isn't a Project open here and a list of ids
    /// does nothing.
    pub(super) fn refresh_diffs_command(&self, args: &[Value]) -> RpcResult {
        let waiting = {
            let mut core = locked(&self.core);
            let (Some(path), Some(ids)) = (
                args.first().and_then(Value::as_str),
                args.get(1).and_then(Value::as_array),
            ) else {
                return Ok(Value::Null);
            };
            let project = PathBuf::from(path);
            if core.closed || !core.host.states.has(&project) {
                return Ok(Value::Null);
            }
            let ids = ids
                .iter()
                .filter(|id| {
                    id.as_f64()
                        .is_some_and(|id| id.is_finite() && id.fract() == 0.0)
                })
                .map(|id| jsjson::property_key(Some(id)))
                .collect();
            let state = core.host.states.get(&project).map_err(store)?;
            let worktrees = state.rest.get("worktrees").and_then(Value::as_object);
            self.refresh_diffs(job(path, worktrees, ids))
        };
        if let Some(refresh) = waiting {
            let _ = refresh.join();
        }
        Ok(Value::Null)
    }

    fn refresh_diffs(&self, job: Job) -> Option<std::thread::JoinHandle<()>> {
        let (Some(owner), Some(events)) = (self.titles.owner.get(), self.titles.events.get())
        else {
            return None;
        };
        let (owner, events) = (owner.clone(), events.clone());
        Some(std::thread::spawn(move || {
            let Some(profile) = owner.upgrade() else {
                return;
            };
            let stats: Vec<(String, Option<Stat>)> = job
                .worktrees
                .iter()
                .map(|(id, worktree)| (id.clone(), profile.diffs.read(worktree)))
                .collect();
            if profile.diffs.closed.load(Ordering::SeqCst)
                || stats.iter().all(|(_, stat)| stat.is_none())
            {
                return;
            }
            let _ = events.transaction(|publication| {
                profile.check_owned()?;
                let mut core = locked(&profile.core);
                if core.closed {
                    return Ok(());
                }
                let path = job.project.to_string_lossy().into_owned();
                if !core.host.is_project_ready(&job.project) {
                    profile.admit_chat_project(&mut core, &path)?;
                }
                let (_, changed) = core
                    .host
                    .states
                    .update(&job.project, Some(&[]), true, |latest| {
                        with_diff_stats(latest, &stats)
                    })
                    .map_err(store)?;
                if changed {
                    core.notices.push_back(Notice::Broadcast {
                        project: job.project.clone(),
                    });
                }
                profile.publish_chat_notices(&mut core, publication)
            });
        }))
    }
}

fn job(path: &str, worktrees: Option<&Map<String, Value>>, ids: Vec<String>) -> Job {
    Job {
        project: PathBuf::from(path),
        worktrees: ids
            .into_iter()
            .map(|id| {
                let worktree = worktrees
                    .and_then(|worktrees| worktrees.get(&id))
                    .cloned()
                    .unwrap_or(Value::Null);
                (id, worktree)
            })
            .collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_step_or_turn_end_refreshes_once_the_debounce_runs_out() {
        let diffs = Diffs::default();
        let chat = "/p#1";
        diffs.observe(
            chat,
            &json!({"type":"step-started","step":{"id":"r","kind":"read"}}),
            0,
        );
        diffs.observe(chat, &json!({"type":"step-completed","id":"r"}), 0);
        assert!(
            diffs.due(i64::MAX).is_empty(),
            "a read step changes no files"
        );
        diffs.observe(
            chat,
            &json!({"type":"step-started","step":{"id":"e","kind":"edit"}}),
            0,
        );
        diffs.observe(chat, &json!({"type":"step-completed","id":"e"}), 100);
        diffs.observe(chat, &json!({"type":"step-completed","id":"unknown"}), 500);
        assert!(diffs.due(500 + EDIT_DEBOUNCE_MS - 1).is_empty());
        assert_eq!(diffs.due(500 + EDIT_DEBOUNCE_MS), vec![chat.to_string()]);
        assert!(diffs.due(i64::MAX).is_empty(), "one refresh per debounce");
        diffs.observe(
            chat,
            &json!({"type":"step-started","step":{"id":"s","kind":"search"}}),
            0,
        );
        diffs.observe(chat, &json!({"type":"turn-completed"}), 2000);
        diffs.observe(chat, &json!({"type":"step-completed","id":"s"}), 2100);
        assert_eq!(diffs.due(2100 + EDIT_DEBOUNCE_MS), vec![chat.to_string()]);
        diffs.close();
        diffs.observe(chat, &json!({"type":"turn-completed"}), 0);
        assert!(diffs.due(i64::MAX).is_empty());
    }

    #[test]
    fn line_counts_follow_node() {
        assert_eq!(sum_numstat("3\t1\ta\n-\t-\tbin\n\n10\t0\tb"), (13, 1));
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("f");
        for (body, lines) in [
            (&b""[..], 0),
            (b"one", 1),
            (b"one\n", 1),
            (b"one\ntwo", 2),
            (b"\n\n", 2),
            (b"a\0b\n", 0),
        ] {
            std::fs::write(&file, body).unwrap();
            assert_eq!(file_line_count(&file), lines, "{body:?}");
        }
        assert_eq!(file_line_count(dir.path()), 0);
    }

    fn listed(state: &Value) -> Vec<String> {
        worktrees_with_chats(
            state["sessions"].as_object(),
            state["messages"].as_array().into_iter().flatten(),
        )
    }

    #[test]
    fn worktrees_with_chats_skip_archived_and_hidden_chats() {
        let state = json!({
            "sessions": {
                "1": {"id": 1, "worktree_id": 1, "summary": {"count": 2}},
                "2": {"id": 2, "worktree_id": 2, "summary": {"count": 0}},
                "3": {"id": 3, "worktree_id": 3, "archived": true, "summary": {"count": 1}},
                "4": {"id": 4, "worktree_id": 4, "routine": {"hidden": true}, "summary": {"count": 1}},
            },
            "messages": [],
        });
        assert_eq!(listed(&state), vec!["1".to_string()]);
        let state = json!({
            "sessions": {"1": {"id": 1, "worktree_id": 1}, "2": {"id": 2, "worktree_id": 2}},
            "messages": [{"session_id": 2}, {"session_id": 2}, {"session_id": 9}],
        });
        assert_eq!(listed(&state), vec!["2".to_string()]);
    }
}
