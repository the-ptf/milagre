//! `pi-rpc.cjs`: Pi in RPC mode, one JSON record per line on stdin and stdout, split on LF only, and `killTree` from
//! `process-tree.cjs` for stopping it with its process group.
use crate::acp::process::{escaped_descendants, signal_descendants, Descendant};
use serde_json::Value;
use std::{
    collections::BTreeMap,
    path::Path,
    process::Stdio,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWriteExt},
    process::Command,
    sync::mpsc,
    task::JoinHandle,
};

const STDERR_TAIL: usize = 8000;
const KILL_GRACE: Duration = Duration::from_millis(2000);
const POLL: Duration = Duration::from_millis(50);

/// How the process ended, worded as `PiRpc.handleExit` does.
#[derive(Clone, Debug)]
pub struct Exit {
    pub code: Option<i32>,
    pub signal: Option<String>,
    pub detail: String,
    /// The spawn failed (Node's `error` event).
    pub spawn_error: bool,
}

/// What the process sends: the records of one read, in order, then its exit.
pub enum RpcInput {
    Lines(Vec<Value>),
    Exit(Exit),
}

pub type Deliver = Arc<dyn Fn(RpcInput) + Send + Sync>;

/// Kills the process group of a Pi whose reader was dropped unreaped, as when its session thread panicked.
struct Orphan {
    pid: i32,
    reaped: Arc<AtomicBool>,
}

impl Drop for Orphan {
    fn drop(&mut self) {
        if !self.reaped.load(Ordering::SeqCst) {
            unsafe {
                libc::kill(-self.pid, libc::SIGKILL);
                libc::kill(self.pid, libc::SIGKILL);
            }
        }
    }
}

/// One Pi process.
pub struct Rpc {
    writer: Option<mpsc::UnboundedSender<Vec<u8>>>,
    pid: Option<u32>,
    reaped: Arc<AtomicBool>,
    /// The session saw its exit.
    pub exited: bool,
    next_id: u64,
}

fn signal_name(signal: i32) -> String {
    let name = match signal {
        libc::SIGHUP => "SIGHUP",
        libc::SIGINT => "SIGINT",
        libc::SIGQUIT => "SIGQUIT",
        libc::SIGILL => "SIGILL",
        libc::SIGTRAP => "SIGTRAP",
        libc::SIGABRT => "SIGABRT",
        libc::SIGBUS => "SIGBUS",
        libc::SIGFPE => "SIGFPE",
        libc::SIGKILL => "SIGKILL",
        libc::SIGUSR1 => "SIGUSR1",
        libc::SIGSEGV => "SIGSEGV",
        libc::SIGUSR2 => "SIGUSR2",
        libc::SIGPIPE => "SIGPIPE",
        libc::SIGALRM => "SIGALRM",
        libc::SIGTERM => "SIGTERM",
        _ => return format!("SIG{signal}"),
    };
    name.into()
}

fn parse(line: &[u8]) -> Option<Value> {
    let line = line.strip_suffix(b"\r").unwrap_or(line);
    let text = String::from_utf8_lossy(line);
    if text.trim().is_empty() {
        return None;
    }
    serde_json::from_str::<Value>(&text)
        .ok()
        .filter(|record| record.is_object() || record.is_array())
}

async fn read_lines(mut stdout: impl AsyncRead + Unpin, deliver: &Deliver) {
    let mut buffer: Vec<u8> = Vec::new();
    let mut chunk = vec![0u8; 64 * 1024];
    loop {
        let read = match stdout.read(&mut chunk).await {
            Ok(0) | Err(_) => break,
            Ok(read) => read,
        };
        buffer.extend_from_slice(&chunk[..read]);
        let mut batch = Vec::new();
        while let Some(index) = buffer.iter().position(|byte| *byte == b'\n') {
            let line: Vec<u8> = buffer.drain(..=index).collect();
            batch.extend(parse(&line[..line.len() - 1]));
        }
        if !batch.is_empty() {
            deliver(RpcInput::Lines(batch));
        }
    }
    if let Some(record) = parse(&buffer) {
        deliver(RpcInput::Lines(vec![record]));
    }
}

async fn read_stderr(mut stderr: impl AsyncRead + Unpin, tail: Arc<Mutex<String>>) {
    let mut buffer: Vec<u8> = Vec::new();
    let mut chunk = vec![0u8; 16 * 1024];
    let add = |line: &[u8]| {
        let line = line.strip_suffix(b"\r").unwrap_or(line);
        let text = String::from_utf8_lossy(line);
        if text.trim().is_empty() {
            return;
        }
        let mut tail = tail.lock().unwrap_or_else(|poison| poison.into_inner());
        tail.push_str(&text);
        tail.push('\n');
        let kept = super::js::utf16_suffix(&tail, STDERR_TAIL).to_owned();
        *tail = kept;
    };
    loop {
        let read = match stderr.read(&mut chunk).await {
            Ok(0) | Err(_) => break,
            Ok(read) => read,
        };
        buffer.extend_from_slice(&chunk[..read]);
        while let Some(index) = buffer.iter().position(|byte| *byte == b'\n') {
            let line: Vec<u8> = buffer.drain(..=index).collect();
            add(&line[..line.len() - 1]);
        }
    }
    add(&buffer);
}

impl Rpc {
    /// `new PiRpc(...).start()`: spawns `program` in its own process group with exactly `env`. A spawn that fails is
    /// reported as an exit, after the caller's first request, as Node's `error` event is.
    pub fn start(
        program: &Path,
        args: &[String],
        cwd: &str,
        env: &BTreeMap<String, String>,
        deliver: Deliver,
    ) -> Rpc {
        let mut command = Command::new(program);
        command
            .args(args)
            .current_dir(cwd)
            .env_clear()
            .envs(env)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .process_group(0)
            .kill_on_drop(false);
        let reaped = Arc::new(AtomicBool::new(false));
        let mut child = match command.spawn() {
            Ok(child) => child,
            Err(error) => {
                let not_found = error.kind() == std::io::ErrorKind::NotFound;
                let detail = if not_found {
                    let name = program
                        .file_name()
                        .map(|name| name.to_string_lossy().into_owned())
                        .unwrap_or_else(|| program.to_string_lossy().into_owned());
                    format!("{name} isn't installed or isn't on your PATH.")
                } else {
                    error.to_string()
                };
                reaped.store(true, Ordering::SeqCst);
                let exit = Exit {
                    code: None,
                    signal: None,
                    detail,
                    spawn_error: true,
                };
                tokio::spawn(async move { deliver(RpcInput::Exit(exit)) });
                let (writer, _) = mpsc::unbounded_channel();
                return Rpc {
                    writer: Some(writer),
                    pid: None,
                    reaped,
                    exited: false,
                    next_id: 1,
                };
            }
        };
        let pid = child.id();
        let (writer, mut lines) = mpsc::unbounded_channel::<Vec<u8>>();
        if let Some(mut stdin) = child.stdin.take() {
            tokio::spawn(async move {
                while let Some(line) = lines.recv().await {
                    if stdin.write_all(&line).await.is_err() {
                        break;
                    }
                }
            });
        }
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        let flag = reaped.clone();
        let orphan = pid
            .and_then(|pid| i32::try_from(pid).ok())
            .map(|pid| Orphan {
                pid,
                reaped: reaped.clone(),
            });
        tokio::spawn(async move {
            let _orphan = orphan;
            let tail = Arc::new(Mutex::new(String::new()));
            let errors = stderr.map(|stderr| tokio::spawn(read_stderr(stderr, tail.clone())));
            if let Some(stdout) = stdout {
                read_lines(stdout, &deliver).await;
            }
            if let Some(errors) = errors {
                let _ = errors.await;
            }
            let status = child.wait().await;
            flag.store(true, Ordering::SeqCst);
            let (code, signal) = match status {
                Ok(status) => {
                    use std::os::unix::process::ExitStatusExt;
                    (status.code(), status.signal().map(signal_name))
                }
                Err(_) => (None, None),
            };
            let stderr = tail
                .lock()
                .unwrap_or_else(|poison| poison.into_inner())
                .trim()
                .to_owned();
            let detail = if stderr.is_empty() {
                let code = code.map_or_else(|| "null".to_owned(), |code| code.to_string());
                let signal = signal
                    .as_ref()
                    .map(|signal| format!(" ({signal})"))
                    .unwrap_or_default();
                format!("Pi exited with code {code}{signal}.")
            } else {
                stderr
            };
            deliver(RpcInput::Exit(Exit {
                code,
                signal,
                detail,
                spawn_error: false,
            }));
        });
        Rpc {
            writer: Some(writer),
            pid,
            reaped,
            exited: false,
            next_id: 1,
        }
    }

    /// The next command id (`m1`, `m2`, …).
    pub fn next_id(&mut self) -> String {
        let id = format!("m{}", self.next_id);
        self.next_id += 1;
        id
    }

    /// `write(record)`: one line on stdin, refused once the process is gone.
    pub fn write(&self, record: &Value) -> Result<(), String> {
        let writer = self
            .writer
            .as_ref()
            .filter(|_| !self.exited)
            .ok_or_else(|| "Pi is not running.".to_owned())?;
        let mut line = serde_json::to_vec(record).map_err(|error| error.to_string())?;
        line.push(b'\n');
        let _ = writer.send(line);
        Ok(())
    }

    /// `close({ descendants })`: `killTree` on the process group, SIGTERM then SIGKILL after the grace, with
    /// `descendants` also every process below Pi that left its group. The handle finishes once they are gone.
    pub fn close(&mut self, descendants: bool) -> JoinHandle<()> {
        let pid = self.pid;
        let reaped = self.reaped.clone();
        tokio::spawn(async move {
            let Some(pid) = pid.and_then(|pid| i32::try_from(pid).ok()) else {
                return;
            };
            let others = if descendants {
                escaped_descendants(pid as u32).await
            } else {
                Vec::new()
            };
            kill_tree(pid, &reaped, &others).await;
        })
    }
}

fn group_alive(pid: i32) -> bool {
    unsafe { libc::kill(-pid, 0) == 0 }
}

fn alive(pid: i32) -> bool {
    unsafe { libc::kill(pid, 0) == 0 }
}

fn leader(others: &[Descendant], entry: &Descendant) -> bool {
    others
        .iter()
        .any(|other| other.pid == entry.pgid && other.pgid == other.pid)
}

fn others_alive(others: &[Descendant]) -> bool {
    others.iter().any(|entry| {
        if leader(others, entry) {
            group_alive(entry.pgid)
        } else {
            alive(entry.pid)
        }
    })
}

fn send(pid: i32, signal: i32, reaped: &AtomicBool, others: &[Descendant]) {
    signal_descendants(others, signal);
    if unsafe { libc::kill(-pid, signal) } == 0 {
        return;
    }
    if std::io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH)
        && reaped.load(Ordering::SeqCst)
    {
        return;
    }
    if !reaped.load(Ordering::SeqCst) {
        unsafe {
            libc::kill(pid, signal);
        }
    }
}

fn tree_alive(pid: i32, reaped: &AtomicBool, others: &[Descendant]) -> bool {
    group_alive(pid) || !reaped.load(Ordering::SeqCst) || others_alive(others)
}

async fn wait_gone(pid: i32, reaped: &AtomicBool, others: &[Descendant], within: Duration) -> bool {
    let deadline = tokio::time::Instant::now() + within;
    loop {
        if !tree_alive(pid, reaped, others) {
            return true;
        }
        if tokio::time::Instant::now() >= deadline {
            return false;
        }
        tokio::time::sleep(POLL).await;
    }
}

async fn kill_tree(pid: i32, reaped: &AtomicBool, others: &[Descendant]) {
    if !tree_alive(pid, reaped, others) {
        return;
    }
    send(pid, libc::SIGTERM, reaped, others);
    if wait_gone(pid, reaped, others, KILL_GRACE).await {
        return;
    }
    send(pid, libc::SIGKILL, reaped, others);
    wait_gone(pid, reaped, others, KILL_GRACE).await;
}
