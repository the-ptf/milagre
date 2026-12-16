//! `opencode-server.cjs`: OpenCode's local server (`opencode serve --stdio`), shared by every Chat of one `opencode`
//! and profile, with Basic auth on a password of Milagre's own, its one event stream, and a lease that stops it once
//! nothing has used it for a while.
use super::http::{self, Failure, Frames, Origin};
use base64::Engine;
use milagre_owner_store::jsjson;
use serde_json::Value;
use std::{
    path::PathBuf,
    process::Stdio,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    process::{Child, ChildStdin, Command},
    sync::{mpsc, Notify},
};

const START_TIMEOUT: Duration = Duration::from_secs(30);
const INFO_TIMEOUT: Duration = Duration::from_secs(5);
/// OpenCode's own request timeout for API calls.
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const SILENCE: Duration = Duration::from_secs(45);
const RECONNECT_DELAYS_MS: [u64; 5] = [250, 1000, 2000, 5000, 10_000];
const KILL_GRACE: Duration = Duration::from_secs(2);

/// An `OpenCodeError`: OpenCode's message, its HTTP status and `_tag`, or the server's exit.
#[derive(Clone, Debug, PartialEq)]
pub struct ServerError {
    pub message: String,
    pub status: Option<u16>,
    pub tag: Option<String>,
    pub exited: bool,
}

impl ServerError {
    pub fn new(message: impl Into<String>) -> Self {
        ServerError {
            message: message.into(),
            status: None,
            tag: None,
            exited: false,
        }
    }
}

/// What the server tells its subscribers.
#[derive(Clone, Debug)]
pub enum Signal {
    Event(Value),
    Reconnected,
    Exit {
        detail: String,
        signal: Option<String>,
    },
}

/// How to launch the server: the program, its whole environment, and the directory it runs in.
#[derive(Clone, Debug)]
pub struct Launch {
    pub program: PathBuf,
    pub env: Vec<(String, String)>,
    pub cwd: PathBuf,
}

impl Launch {
    /// `serverKey(command, env)`.
    pub(super) fn key(&self) -> String {
        let get = |name: &str| {
            self.env
                .iter()
                .rev()
                .find(|(key, _)| key == name)
                .map_or(Value::Null, |(_, value)| Value::String(value.clone()))
        };
        jsjson::to_string(&Value::Array(vec![
            Value::String(self.program.to_string_lossy().into_owned()),
            get("HOME"),
            get("XDG_DATA_HOME"),
            get("XDG_CONFIG_HOME"),
            get("XDG_STATE_HOME"),
            get("OPENCODE_CONFIG_DIR"),
            get("OPENCODE_DB"),
        ]))
    }
}

pub struct Server {
    auth: String,
    origin: Mutex<Option<Origin>>,
    exit: Mutex<Option<ServerError>>,
    exited: AtomicBool,
    stopping: AtomicBool,
    stderr: Mutex<String>,
    subscribers: Mutex<Vec<(u64, mpsc::UnboundedSender<Signal>)>>,
    next: AtomicU64,
    stdin: Mutex<Option<ChildStdin>>,
    pid: Mutex<Option<u32>>,
    gone: Notify,
    stop_stream: Notify,
}

impl std::fmt::Debug for Server {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Server")
            .field("pid", &self.pid())
            .finish_non_exhaustive()
    }
}

fn signal_name(signal: i32) -> String {
    match signal {
        1 => "SIGHUP".into(),
        2 => "SIGINT".into(),
        3 => "SIGQUIT".into(),
        6 => "SIGABRT".into(),
        9 => "SIGKILL".into(),
        11 => "SIGSEGV".into(),
        13 => "SIGPIPE".into(),
        15 => "SIGTERM".into(),
        other => format!("SIG{other}"),
    }
}

impl Server {
    pub(super) fn new() -> Arc<Server> {
        let password = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .encode(super::js::random_bytes::<32>());
        let auth = format!(
            "Basic {}",
            base64::engine::general_purpose::STANDARD.encode(format!("opencode:{password}"))
        );
        Arc::new(Server {
            auth,
            origin: Mutex::new(None),
            exit: Mutex::new(None),
            exited: AtomicBool::new(false),
            stopping: AtomicBool::new(false),
            stderr: Mutex::new(String::new()),
            subscribers: Mutex::new(Vec::new()),
            next: AtomicU64::new(0),
            stdin: Mutex::new(None),
            pid: Mutex::new(None),
            gone: Notify::new(),
            stop_stream: Notify::new(),
        })
    }

    fn password(&self) -> String {
        let encoded = self.auth.trim_start_matches("Basic ");
        let decoded = base64::engine::general_purpose::STANDARD
            .decode(encoded)
            .unwrap_or_default();
        String::from_utf8_lossy(&decoded)
            .trim_start_matches("opencode:")
            .to_owned()
    }

    pub fn exited(&self) -> bool {
        self.exited.load(Ordering::SeqCst)
    }

    pub fn pid(&self) -> Option<u32> {
        if self.exited() {
            None
        } else {
            *lock(&self.pid)
        }
    }

    /// Every later signal, until [`Server::unsubscribe`].
    pub fn subscribe(&self) -> (u64, mpsc::UnboundedReceiver<Signal>) {
        let id = self.next.fetch_add(1, Ordering::SeqCst);
        let (sender, receiver) = mpsc::unbounded_channel();
        lock(&self.subscribers).push((id, sender));
        (id, receiver)
    }

    pub fn unsubscribe(&self, id: u64) {
        lock(&self.subscribers).retain(|(key, _)| *key != id);
    }

    fn emit(&self, signal: Signal) {
        lock(&self.subscribers).retain(|(_, sender)| sender.send(signal.clone()).is_ok());
    }

    fn exit_error(&self) -> ServerError {
        lock(&self.exit)
            .clone()
            .unwrap_or_else(|| ServerError::new("OpenCode's server stopped."))
    }

    fn handle_exit(&self, code: Option<i32>, signal: Option<String>, error: Option<String>) {
        if self.exited.swap(true, Ordering::SeqCst) {
            return;
        }
        self.stop_stream.notify_waiters();
        let last = lock(&self.stderr)
            .trim()
            .split('\n')
            .next_back()
            .unwrap_or("")
            .to_owned();
        let detail = match error {
            Some(error) if !error.is_empty() => error,
            _ if !last.is_empty() => last,
            _ => format!(
                "OpenCode's server exited with code {}{}.",
                code.map_or("null".to_owned(), |code| code.to_string()),
                signal
                    .as_ref()
                    .map(|signal| format!(" ({signal})"))
                    .unwrap_or_default()
            ),
        };
        *lock(&self.exit) = Some(ServerError {
            exited: true,
            ..ServerError::new(detail.clone())
        });
        self.emit(Signal::Exit { detail, signal });
        self.gone.notify_waiters();
    }

    /// One API call: JSON in and out, a 204 answers `null`.
    pub async fn request(
        &self,
        method: &str,
        path: &str,
        body: Option<&Value>,
        query: &[(String, String)],
        timeout: Option<Duration>,
    ) -> Result<Value, ServerError> {
        if self.exited() {
            return Err(self.exit_error());
        }
        let origin = lock(&self.origin)
            .clone()
            .ok_or_else(|| ServerError::new("OpenCode's server isn't listening."))?;
        let mut target = path.to_owned();
        for (index, (key, value)) in query.iter().enumerate() {
            target.push(if index == 0 && !path.contains('?') {
                '?'
            } else {
                '&'
            });
            target.push_str(&http::form_encode(key));
            target.push('=');
            target.push_str(&http::form_encode(value));
        }
        let mut headers = vec![
            ("authorization", self.auth.as_str()),
            ("accept", "application/json"),
        ];
        let encoded = body.map(jsjson::to_string);
        if encoded.is_some() {
            headers.push(("content-type", "application/json"));
        }
        let answer = http::request(
            &origin,
            method,
            &target,
            &headers,
            encoded.as_deref().map(str::as_bytes),
            timeout,
        )
        .await;
        let response = match answer {
            Ok(response) => response,
            Err(_) if self.exited() => return Err(self.exit_error()),
            Err(Failure::Timeout) => {
                let seconds = timeout.map_or(0, |limit| {
                    (limit.as_millis() as f64 / 1000.0).round() as u64
                });
                return Err(ServerError::new(format!(
                    "OpenCode didn't answer {method} {path} within {seconds} s."
                )));
            }
            Err(Failure::Network(_)) => return Err(ServerError::new("fetch failed")),
        };
        let text = String::from_utf8_lossy(&response.body);
        let json = if text.is_empty() {
            Value::Null
        } else {
            jsjson::parse(&text).unwrap_or(Value::Null)
        };
        if !response.ok() {
            let message = json
                .get("message")
                .and_then(Value::as_str)
                .filter(|message| !message.is_empty() && *message != "<none>")
                .map_or_else(
                    || format!("OpenCode answered HTTP {}.", response.status),
                    str::to_owned,
                );
            return Err(ServerError {
                message,
                status: Some(response.status),
                tag: json.get("_tag").and_then(Value::as_str).map(str::to_owned),
                exited: false,
            });
        }
        Ok(json)
    }

    pub(super) async fn start(self: &Arc<Self>, launch: &Launch) -> Result<(), ServerError> {
        let mut env: Vec<(String, String)> = launch
            .env
            .iter()
            .filter(|(key, _)| key != "OPENCODE_SERVER_PASSWORD")
            .cloned()
            .collect();
        for (key, value) in [
            ("OPENCODE_PASSWORD", self.password()),
            ("OPENCODE_DISABLE_AUTOUPDATE", "1".into()),
            ("OPENCODE_CLIENT", "milagre".into()),
        ] {
            env.retain(|(name, _)| name != key);
            env.push((key.into(), value));
        }
        let cwd = std::fs::canonicalize(&launch.cwd).unwrap_or_else(|_| launch.cwd.clone());
        let mut command = Command::new(&launch.program);
        command
            .args(["serve", "--stdio", "--hostname", "127.0.0.1", "--port", "0"])
            .env_clear()
            .envs(env)
            .current_dir(cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        #[cfg(unix)]
        command.process_group(0);
        let mut child = match command.spawn() {
            Ok(child) => child,
            Err(error) => {
                let detail = if error.kind() == std::io::ErrorKind::NotFound {
                    "opencode isn't installed or isn't on your PATH.".to_owned()
                } else {
                    error.to_string()
                };
                self.handle_exit(None, None, Some(detail));
                return Err(self.exit_error());
            }
        };
        *lock(&self.pid) = child.id();
        *lock(&self.stdin) = child.stdin.take();
        let (listening, mut url) = mpsc::unbounded_channel();
        if let Some(stdout) = child.stdout.take() {
            tokio::spawn(async move {
                let mut lines = BufReader::new(stdout).lines();
                let mut found = false;
                while let Ok(Some(line)) = lines.next_line().await {
                    if !found {
                        if let Some(url) = read_url(&line) {
                            found = true;
                            let _ = listening.send(url);
                        }
                    }
                }
            });
        }
        if let Some(stderr) = child.stderr.take() {
            let server = Arc::downgrade(self);
            tokio::spawn(async move {
                let mut lines = BufReader::new(stderr).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    let Some(server) = server.upgrade() else {
                        return;
                    };
                    let mut tail = lock(&server.stderr);
                    tail.push_str(&line);
                    tail.push('\n');
                    let units = super::js::length(&tail);
                    if units > 8000 {
                        *tail = super::js::tail(&tail, 8000).to_owned();
                    }
                }
            });
        }
        tokio::spawn(watch(Arc::downgrade(self), child));
        let gone = self.gone.notified();
        tokio::pin!(gone);
        gone.as_mut().enable();
        let deadline = tokio::time::Instant::now() + START_TIMEOUT;
        let timed_out = || ServerError::new("OpenCode's server didn't start within 30 s.");
        let result: Result<(), ServerError> = async {
            let found = tokio::select! {
                found = url.recv() => found,
                _ = &mut gone => return Err(self.exit_error()),
                _ = tokio::time::sleep_until(deadline) => return Err(timed_out()),
            };
            let Some(found) = found else {
                gone.as_mut().await;
                return Err(self.exit_error());
            };
            let origin = Origin::parse(&found).ok_or_else(|| {
                ServerError::new(
                    "OpenCode's server listens somewhere Milagre won't send its password.",
                )
            })?;
            *lock(&self.origin) = Some(origin);
            self.request("GET", "/api/info", None, &[], Some(INFO_TIMEOUT))
                .await?;
            let connected = self.connect_events();
            tokio::select! {
                connected = connected => connected,
                _ = &mut gone => Err(self.exit_error()),
                _ = tokio::time::sleep_until(deadline) => Err(timed_out()),
            }
        }
        .await;
        if result.is_err() {
            self.stop().await;
        }
        result
    }

    /// Subscribes to OpenCode's event stream; resolves once connected, keeps reconnecting after.
    async fn connect_events(self: &Arc<Self>) -> Result<(), ServerError> {
        let (connected, mut first) = mpsc::unbounded_channel::<Result<(), ServerError>>();
        let server = Arc::downgrade(self);
        tokio::spawn(async move {
            let mut attempt = 0usize;
            let mut was_connected = false;
            loop {
                let Some(live) = server.upgrade() else { return };
                if live.exited() || live.stopping.load(Ordering::SeqCst) {
                    return;
                }
                let ok = live
                    .read_events(&mut || {
                        attempt = 0;
                        if was_connected {
                            Some(Signal::Reconnected)
                        } else {
                            was_connected = true;
                            let _ = connected.send(Ok(()));
                            None
                        }
                    })
                    .await;
                if live.exited() || live.stopping.load(Ordering::SeqCst) {
                    return;
                }
                if !was_connected && !ok && attempt >= RECONNECT_DELAYS_MS.len() {
                    let _ = connected.send(Err(ServerError::new(
                        "Milagre couldn't read OpenCode's events.",
                    )));
                    return;
                }
                drop(live);
                let delay = RECONNECT_DELAYS_MS[attempt.min(RECONNECT_DELAYS_MS.len() - 1)];
                tokio::time::sleep(Duration::from_millis(delay)).await;
                attempt += 1;
            }
        });
        first
            .recv()
            .await
            .unwrap_or_else(|| Err(ServerError::new("Milagre couldn't read OpenCode's events.")))
    }

    async fn read_events(&self, on_connected: &mut (dyn FnMut() -> Option<Signal> + Send)) -> bool {
        let Some(origin) = lock(&self.origin).clone() else {
            return false;
        };
        let stopped = self.stop_stream.notified();
        tokio::pin!(stopped);
        stopped.as_mut().enable();
        let headers = [
            ("authorization", self.auth.as_str()),
            ("accept", "text/event-stream"),
        ];
        let opened = tokio::select! {
            opened = http::stream(&origin, "/api/event", &headers) => opened,
            _ = &mut stopped => return false,
            _ = tokio::time::sleep(SILENCE) => return false,
        };
        let Ok((status, mut body)) = opened else {
            return false;
        };
        if !(200..300).contains(&status) {
            return false;
        }
        let mut frames = Frames::default();
        loop {
            let piece = tokio::select! {
                piece = body.next() => piece,
                _ = &mut stopped => return false,
                _ = tokio::time::sleep(SILENCE) => return false,
            };
            let bytes = match piece {
                Ok(Some(bytes)) => bytes,
                Ok(None) => return true,
                Err(_) => return false,
            };
            for data in frames.push(&bytes) {
                let Ok(event) = jsjson::parse(&data) else {
                    continue;
                };
                match event.get("type").and_then(Value::as_str) {
                    Some("server.connected") => {
                        if let Some(signal) = on_connected() {
                            self.emit(signal);
                        }
                    }
                    Some(_) => self.emit(Signal::Event(event)),
                    None => {}
                }
            }
        }
    }

    /// Closes its stdin (`--stdio` exits then), then stops its process group: SIGTERM, SIGKILL after 2 s.
    pub async fn stop(&self) {
        self.stopping.store(true, Ordering::SeqCst);
        self.stop_stream.notify_waiters();
        let gone = self.gone.notified();
        tokio::pin!(gone);
        gone.as_mut().enable();
        if self.exited() {
            return;
        }
        drop(lock(&self.stdin).take());
        let Some(pid) = *lock(&self.pid) else { return };
        signal_group(pid, Kill::Term);
        if tokio::time::timeout(KILL_GRACE, &mut gone).await.is_err() && !self.exited() {
            signal_group(pid, Kill::Kill);
            let _ = tokio::time::timeout(KILL_GRACE, gone).await;
        }
    }
}

enum Kill {
    Term,
    Kill,
}

#[cfg(unix)]
fn signal_group(pid: u32, kill: Kill) {
    let signal = match kill {
        Kill::Term => libc::SIGTERM,
        Kill::Kill => libc::SIGKILL,
    };
    if let Ok(pid) = i32::try_from(pid) {
        // SAFETY: kill(2) on the process group this module started; it touches no memory of ours.
        unsafe {
            libc::kill(-pid, signal);
        }
    }
}

#[cfg(not(unix))]
fn signal_group(_pid: u32, _kill: Kill) {}

async fn watch(server: std::sync::Weak<Server>, mut child: Child) {
    let status = child.wait().await;
    let Some(server) = server.upgrade() else {
        return;
    };
    match status {
        Ok(status) => {
            #[cfg(unix)]
            let signal = std::os::unix::process::ExitStatusExt::signal(&status).map(signal_name);
            #[cfg(not(unix))]
            let signal = None;
            server.handle_exit(status.code(), signal, None);
        }
        Err(error) => server.handle_exit(None, None, Some(error.to_string())),
    }
}

fn read_url(line: &str) -> Option<String> {
    if let Ok(parsed) = serde_json::from_str::<Value>(line) {
        if let Some(url) = parsed.get("url").and_then(Value::as_str) {
            return Some(url.to_owned());
        }
    }
    let lower = line.to_ascii_lowercase();
    let at = lower.find("server listening on")?;
    let rest = line[at + "server listening on".len()..].trim_start();
    let url: String = rest.chars().take_while(|c| !c.is_whitespace()).collect();
    (url.starts_with("http://") || url.starts_with("https://")).then_some(url)
}

pub(super) fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poison| poison.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_listening_line() {
        assert_eq!(
            read_url("{\"url\":\"http://127.0.0.1:5\"}").as_deref(),
            Some("http://127.0.0.1:5")
        );
        assert_eq!(
            read_url("opencode server listening on http://127.0.0.1:4096 now").as_deref(),
            Some("http://127.0.0.1:4096")
        );
        assert_eq!(read_url("starting"), None);
        let launch = Launch {
            program: "/bin/opencode".into(),
            env: vec![("HOME".into(), "/h".into())],
            cwd: "/tmp".into(),
        };
        assert_eq!(
            launch.key(),
            "[\"/bin/opencode\",\"/h\",null,null,null,null,null]"
        );
        let server = Server::new();
        assert_eq!(server.password().len(), 43);
    }
}
