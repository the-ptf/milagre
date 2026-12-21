use crate::{
    diagnostics::{increment, Counters},
    pages::Pages,
    profile::assert_same_user,
    protocol::{read_frame_with, safe_integer, valid_id_with},
    state_form::{message_changes, Form},
    state_patch, DataDirEndpoint, DisconnectDiagnostics, DisconnectReason, IsolatedProfile,
    RpcError, RpcResult, MAX_FRAME_BYTES, MAX_PENDING, VERSION,
};
use hmac::{Hmac, Mac};
use rand::{rngs::OsRng, RngCore};
use serde_json::{json, Map, Value};
use sha2::Sha256;
use std::{
    collections::HashMap,
    fs,
    io::{BufReader, Write},
    net::Shutdown,
    os::unix::{
        fs::{MetadataExt, OpenOptionsExt, PermissionsExt},
        net::{UnixListener, UnixStream},
    },
    path::Path,
    sync::{
        atomic::{AtomicBool, AtomicU64, AtomicU8, AtomicUsize, Ordering},
        mpsc::{self, SyncSender},
        Arc, Condvar, Mutex, Weak,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

#[derive(Clone)]
pub struct Config {
    pub max_frame_bytes: usize,
    /// Per-client queued and currently writing bytes. None retains twice the frame limit.
    /// Independent of the unchanged 64-frame queue bound.
    pub outgoing_budget_bytes: Option<usize>,
    pub page_budget_bytes: usize,
    pub page_ttl: Duration,
    pub max_clients: usize,
    pub require_authentication: bool,
    pub authentication_timeout: Duration,
    pub shutdown_timeout: Duration,
}
impl Default for Config {
    fn default() -> Self {
        Self {
            max_frame_bytes: MAX_FRAME_BYTES,
            outgoing_budget_bytes: None,
            page_budget_bytes: 128 * 1024 * 1024,
            page_ttl: Duration::from_secs(30),
            max_clients: 64,
            require_authentication: false,
            authentication_timeout: Duration::from_secs(5),
            shutdown_timeout: Duration::from_secs(10),
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ClientView {
    pub focused: bool,
    pub project_path: Option<String>,
    pub link_id: Option<String>,
    pub chat_id: Option<String>,
}
impl ClientView {
    pub fn value(&self) -> Value {
        json!({"focused":self.focused,"projectPath":self.project_path,"linkId":self.link_id,"chatId":self.chat_id})
    }
}

/// No actor or client ID is accepted from request arguments. Every context belongs to its socket.
#[derive(Clone)]
pub struct ClientContext {
    client: Arc<Client>,
    pub events: EventSink,
}
impl ClientContext {
    pub fn client_id(&self) -> u64 {
        self.client.id
    }
    pub fn view(&self) -> ClientView {
        self.client.view.lock().unwrap().clone()
    }
    pub fn is_connected(&self) -> bool {
        !self.client.closed.load(Ordering::Acquire)
    }
    pub fn disconnect(&self) {
        self.client.disconnect(DisconnectReason::HandlerRequested);
    }
}

/// A refusal guarantees that shutdown did not begin and normal admission is safe.
/// All failures after shutdown starts must remain `Incomplete` for explicit retry.
pub enum ShutdownError {
    Refused(RpcError),
    Incomplete(RpcError),
}

/// A future owner adapter implements this boundary. No Project or provider implementation is implied.
pub trait Handler: Send + Sync + 'static {
    /// Nonblocking cancellation of explicitly owned read lanes before accepted
    /// commands drain. Never release owner/storage authority or claim cleanup
    /// here; shutdown_attempt remains responsible for confirmed cleanup.
    fn begin_shutdown(&self) {}
    /// Decode one bounded frame. The same representation must be used by encode_request_id,
    /// encode_result and string_len. Default handlers use ordinary Unicode; an owner may use lossless UTF-16.
    fn decode_request(&self, frame: &[u8]) -> Result<Value, RpcError> {
        serde_json::from_slice(frame)
            .map_err(|_| RpcError::new("INVALID_REQUEST", "Expected a JSON frame"))
    }
    fn encode_request_id(&self, id: &Value) -> Result<String, RpcError> {
        Ok(id.to_string())
    }
    fn string_len(&self, string: &str) -> usize {
        string.encode_utf16().count()
    }
    fn methods(&self) -> Vec<String>;
    fn invoke(&self, method: &str, args: &[Value], context: &ClientContext) -> RpcResult;
    /// Called under the publication lock. Do not publish events from inside snapshot.
    fn snapshot(&self, context: &ClientContext) -> RpcResult;
    /// Serialize domain results. An adapter may preserve JavaScript lone surrogates using JSON escapes.
    /// Must return one valid JSON value without literal newlines. Page fragments bypass this hook.
    fn encode_result(&self, result: &Value) -> Result<String, RpcError> {
        Ok(result.to_string())
    }
    fn view_changed(&self, _context: &ClientContext) -> RpcResult {
        Ok(Value::Null)
    }
    /// After `daemon:focus` with `focused: true` (daemon-methods.cjs `runtime.focused(view)`), once the view changed.
    fn focused(&self, _context: &ClientContext) -> RpcResult {
        Ok(Value::Null)
    }
    /// After `chat:set-open` (daemon-methods.cjs `runtime.chatOpened`), once the view changed.
    fn chat_opened(&self, _context: &ClientContext) -> RpcResult {
        Ok(Value::Null)
    }
    /// Accepted commands have completed before this runs. Failure leaves the listener available for another stop.
    fn shutdown(&self) -> RpcResult {
        Ok(Value::Null)
    }
    /// Typed admission decision for this attempt. Existing handlers fail closed.
    /// Override only when the owner can prove that a refusal left it running.
    fn shutdown_attempt(&self) -> Result<(), ShutdownError> {
        self.shutdown()
            .map(|_| ())
            .map_err(ShutdownError::Incomplete)
    }
    /// Out-of-band loss of the process holding the launcher's lifetime pipe.
    /// This is never selected by an RPC. Resource owners may cancel active work,
    /// but must retain authority until actual cleanup completes. Other handlers
    /// keep their ordinary refusal semantics by default.
    fn shutdown_after_launcher_loss(&self) -> Result<(), ShutdownError> {
        self.shutdown_attempt()
    }
    /// The epoch this owner's state numbers belong to. An owner that publishes numbered states
    /// ([`Publication::emit_state`]) returns it, and its clients may ask for changes instead of whole states
    /// (`daemon:state-patches`, `state-patches-v1`).
    fn state_epoch(&self) -> Option<String> {
        None
    }
    /// Notification only. Must not block, publish events or reenter the server. Resource owners must drain in shutdown.
    fn disconnected(&self, _client_id: u64) {}
}

#[derive(Clone)]
pub struct EventSink {
    inner: Weak<Inner>,
}
impl EventSink {
    pub fn emit(&self, channel: &str, payload: Value) -> Result<u64, RpcError> {
        self.transaction(|publication| publication.emit(channel, payload))
    }
    /// Mutate handler state and publish its event inside this closure, taking the handler lock *after* this lock.
    /// Snapshot uses the same lock, so its event watermark can never skip a state change absent from the snapshot.
    pub fn transaction<T>(
        &self,
        update: impl FnOnce(&Publication<'_>) -> Result<T, RpcError>,
    ) -> Result<T, RpcError> {
        let inner = self
            .inner
            .upgrade()
            .ok_or_else(|| RpcError::new("DAEMON_CLOSED", "Server is closed"))?;
        let _guard = inner.publication.lock().unwrap();
        update(&Publication { inner: &inner })
    }
}
/// The number of a state being published, and the numbered state it follows (server.cjs `sentStates`).
pub struct StateNumber<'a> {
    pub version: u64,
    pub epoch: &'a str,
    pub previous: Option<(u64, &'a Value)>,
}

pub struct Publication<'a> {
    inner: &'a Inner,
}
impl Publication<'_> {
    pub fn emit(&self, channel: &str, payload: Value) -> Result<u64, RpcError> {
        self.publish(channel, payload, None)
    }
    /// Publishes a payload whose `state` has a number: a client that asked for numbered states gets what changed since
    /// the state before it, the others get `payload` as [`Self::emit`] sends it.
    pub fn emit_state(
        &self,
        channel: &str,
        payload: Value,
        number: StateNumber<'_>,
    ) -> Result<u64, RpcError> {
        self.publish(channel, payload, Some(number))
    }
    fn publish(
        &self,
        channel: &str,
        payload: Value,
        number: Option<StateNumber<'_>>,
    ) -> Result<u64, RpcError> {
        if channel.is_empty() || channel.len() > 128 {
            return Err(RpcError::new("INVALID_EVENT", "Invalid event channel"));
        }
        let mut clients: Vec<_> = self
            .inner
            .clients
            .lock()
            .unwrap()
            .values()
            .filter(|client| client.authenticated.load(Ordering::Acquire))
            .map(|client| (client.clone(), *client.form.lock().unwrap()))
            .collect();
        let leaner = |form: &Option<Form>| {
            form.filter(|_| {
                number.is_some() || (channel == "agent:event" && payload.get("state").is_none())
            })
        };
        for (_, form) in &mut clients {
            *form = leaner(form);
        }
        let seq = self.inner.sequence.fetch_add(1, Ordering::AcqRel) + 1;
        let mut frames: Vec<(Option<Form>, Arc<[u8]>)> = Vec::new();
        if clients.is_empty() || clients.iter().any(|(_, form)| form.is_none()) {
            let whole = self.whole_frame(channel, payload.clone(), seq)?;
            frames.push((None, whole.into()));
        }
        for form in clients.iter().filter_map(|(_, form)| *form) {
            if frames.iter().any(|(made, _)| *made == Some(form)) {
                continue;
            }
            let frame = match &number {
                Some(number) => self.numbered_frame(channel, &payload, number, form, seq)?,
                None => {
                    let mut taken = payload.clone();
                    form.agent_event(&mut taken);
                    self.whole_frame(channel, taken, seq)?
                }
            };
            frames.push((Some(form), frame.into()));
        }
        for (client, form) in clients {
            if let Some((_, frame)) = frames.iter().find(|(made, _)| *made == form) {
                let _ = client.enqueue(frame.to_vec());
            }
        }
        Ok(seq)
    }
    fn whole_frame(
        &self,
        channel: &str,
        mut payload: Value,
        seq: u64,
    ) -> Result<Vec<u8>, RpcError> {
        if let Some(object) = payload.as_object_mut() {
            let state_too_large = object
                .get("state")
                .map(|state| self.inner.handler.encode_result(state))
                .transpose()?
                .is_some_and(|text| text.len() > self.inner.config.max_frame_bytes / 4);
            if state_too_large {
                object.remove("state");
                object.insert("stateTooLarge".into(), Value::Bool(true));
            }
        }
        self.frame(channel, &payload, seq)
    }
    /// server.cjs `statePatchOf`: the change since the numbered state before, or `resync` when there is none or it is
    /// too large to send with an event.
    fn numbered_frame(
        &self,
        channel: &str,
        payload: &Value,
        number: &StateNumber<'_>,
        form: Form,
        seq: u64,
    ) -> Result<Vec<u8>, RpcError> {
        let state = payload
            .get("state")
            .ok_or_else(|| RpcError::new("INVALID_EVENT", "A numbered event needs a state"))?;
        let mut rest: Map<String, Value> = payload
            .as_object()
            .into_iter()
            .flatten()
            .filter(|(key, _)| !matches!(key.as_str(), "state" | "version" | "epoch"))
            .map(|(key, value)| (key.clone(), value.clone()))
            .collect();
        if let Some((base, previous)) = number.previous {
            let limits = state_patch::Limits {
                input_nodes: 1_048_576,
                input_bytes: 128 * 1024 * 1024,
                output_bytes: self.inner.config.max_frame_bytes / 4,
                ..Default::default()
            };
            let patch = state_patch::diff(&form.state(previous), &form.state(state), limits);
            if let Ok(patch) = patch {
                let mut body = rest.clone();
                if let Some(patch) = patch {
                    body.insert("patch".into(), patch);
                }
                if !form.messages {
                    body.insert("messages".into(), message_changes(previous, state));
                }
                body.insert("base".into(), json!(base));
                body.insert("version".into(), json!(number.version));
                body.insert("epoch".into(), json!(number.epoch));
                let frame = self.frame(channel, &Value::Object(body), seq);
                if let Some(frame) = frame
                    .ok()
                    .filter(|frame| frame.len() <= self.inner.config.max_frame_bytes / 4)
                {
                    return Ok(frame);
                }
            }
        }
        rest.insert("resync".into(), json!(true));
        rest.insert("version".into(), json!(number.version));
        rest.insert("epoch".into(), json!(number.epoch));
        self.frame(channel, &Value::Object(rest), seq)
    }
    fn frame(&self, channel: &str, payload: &Value, seq: u64) -> Result<Vec<u8>, RpcError> {
        // Keep v/event first: production client's events:false fast path depends on this byte prefix.
        let payload = self.inner.handler.encode_result(payload)?;
        if payload.contains(['\n', '\r']) {
            return Err(RpcError::new(
                "INVALID_RESPONSE",
                "Encoded event payload must fit one JSON line",
            ));
        }
        let frame = format!("{{\"v\":{VERSION},\"event\":{{\"channel\":{},\"payload\":{payload},\"seq\":{seq}}}}}\n", json!(channel)).into_bytes();
        if frame.len() > self.inner.config.max_frame_bytes {
            return Err(RpcError::new(
                "FRAME_TOO_LARGE",
                "Event exceeds the local daemon size limit",
            ));
        }
        Ok(frame)
    }
}

pub struct Server {
    inner: Arc<Inner>,
    acceptor: Option<JoinHandle<()>>,
}
impl Server {
    pub fn bind(
        profile: IsolatedProfile,
        handler: Arc<dyn Handler>,
        config: Config,
    ) -> Result<Self, RpcError> {
        Self::bind_endpoint(Endpoint::Isolated(profile), handler, config)
    }
    /// Binds the socket the Node daemon derives for a data directory this process owns (see [`DataDirEndpoint`]).
    /// A socket file left at that path is removed first, as the Node daemon does once it holds the directory's lock,
    /// and only while the lock still proves it. `daemon:status` reports the endpoint's version and real data directory
    /// in the Node daemon's shape. Authentication (Windows) is not supported on this endpoint.
    pub fn bind_data_dir(
        endpoint: DataDirEndpoint,
        handler: Arc<dyn Handler>,
        config: Config,
    ) -> Result<Self, RpcError> {
        if config.require_authentication {
            return Err(RpcError::new(
                "INVALID_CONFIG",
                "A data directory endpoint doesn't support local authentication",
            ));
        }
        let directory = endpoint
            .socket_path()
            .parent()
            .ok_or_else(|| RpcError::new("UNSAFE_SOCKET", "The socket path has no folder"))?
            .to_owned();
        crate::data_dir::prepare_socket_directory(&directory)?;
        endpoint.remove_stale_socket()?;
        Self::bind_endpoint(Endpoint::DataDir(endpoint), handler, config)
    }
    fn bind_endpoint(
        profile: Endpoint,
        handler: Arc<dyn Handler>,
        config: Config,
    ) -> Result<Self, RpcError> {
        if !(1024..=MAX_FRAME_BYTES).contains(&config.max_frame_bytes)
            || config.outgoing_budget_bytes.is_some_and(|budget| {
                budget < config.max_frame_bytes + 1 || budget > 2 * MAX_FRAME_BYTES
            })
            || config.page_budget_bytes == 0
            || config.page_budget_bytes > 128 * 1024 * 1024
            || !(1..=128).contains(&config.max_clients)
        {
            return Err(RpcError::new(
                "INVALID_CONFIG",
                "Frame, outgoing, page or client budget is outside the supported limits",
            ));
        }
        let token = if config.require_authentication {
            let Endpoint::Isolated(isolated) = &profile else {
                return Err(RpcError::new(
                    "INVALID_CONFIG",
                    "Authentication tokens live only in a fresh isolated profile",
                ));
            };
            let token = nonce();
            let directory = isolated.path().join("daemon-private");
            fs::create_dir(&directory)?;
            fs::set_permissions(&directory, fs::Permissions::from_mode(0o700))?;
            let mut file = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .mode(0o600)
                .open(directory.join("token"))?;
            file.write_all(token.as_bytes())?;
            Some(token)
        } else {
            None
        };
        // bind never unlinks an existing endpoint, even one that appears stale.
        let listener = UnixListener::bind(profile.socket_path())?;
        let socket_meta = fs::symlink_metadata(profile.socket_path())?;
        let setup = fs::set_permissions(profile.socket_path(), fs::Permissions::from_mode(0o600))
            .and_then(|()| listener.set_nonblocking(true));
        if let Err(error) = setup {
            if fs::symlink_metadata(profile.socket_path()).is_ok_and(|meta| {
                (meta.dev(), meta.ino()) == (socket_meta.dev(), socket_meta.ino())
            }) {
                let _ = fs::remove_file(profile.socket_path());
            }
            return Err(error.into());
        }
        let inner = Arc::new(Inner {
            profile,
            socket_identity: (socket_meta.dev(), socket_meta.ino()),
            config,
            handler,
            token,
            clients: Mutex::new(HashMap::new()),
            next_client: AtomicU64::new(0),
            sequence: AtomicU64::new(0),
            publication: Mutex::new(()),
            closing: AtomicBool::new(false),
            stopped: AtomicBool::new(false),
            active: Mutex::new(0),
            drained: Condvar::new(),
            shutdown_lock: Mutex::new(()),
            diagnostics: Counters::default(),
        });
        let accepting = inner.clone();
        let acceptor = thread::spawn(move || {
            accept_loop(
                accepting,
                || listener.accept().map(|(socket, _)| socket),
                thread::sleep,
                |message| eprintln!("{message}"),
            );
        });
        Ok(Self {
            inner,
            acceptor: Some(acceptor),
        })
    }
    /// Fixed counters for the first locally observed close cause. No client identity or payload is retained.
    pub fn disconnect_diagnostics(&self) -> DisconnectDiagnostics {
        self.inner.diagnostics.snapshot()
    }
    pub fn profile_path(&self) -> &Path {
        self.inner.profile.path()
    }
    pub fn socket_path(&self) -> &Path {
        self.inner.profile.socket_path()
    }
    pub fn events(&self) -> EventSink {
        EventSink {
            inner: Arc::downgrade(&self.inner),
        }
    }
    pub fn is_stopped(&self) -> bool {
        self.inner.stopped.load(Ordering::Acquire)
    }
    pub fn shutdown(&self) -> Result<(), RpcError> {
        self.inner.shutdown(None)
    }
    /// The owning launcher has closed its lifetime pipe. Unlike a viewer
    /// disconnect or daemon:stop, this invokes the explicit owner-loss policy.
    /// A failed/pending result is not a cleanup acknowledgement.
    pub fn shutdown_after_launcher_loss(&self) -> Result<(), RpcError> {
        self.inner.shutdown_with(None, true)
    }
    /// Executable teardown: wait for EOF/stop workers to release this fresh
    /// fixture before main exits. `shutdown` alone does not consume Arc owners,
    /// and Rust does not keep the process alive for background thread destructors.
    /// This never removes a path itself; only IsolatedProfile's TempDir Drop does.
    pub fn finish(mut server: Arc<Self>) -> Result<(), RpcError> {
        server.shutdown()?;
        let expires = Instant::now() + server.inner.config.shutdown_timeout;
        let profile = server.profile_path().to_owned();
        let data_dir = matches!(server.inner.profile, Endpoint::DataDir(_));
        let socket = server.socket_path().to_owned();
        let identity = server.inner.socket_identity;
        loop {
            match Arc::try_unwrap(server) {
                Ok(owned) => {
                    drop(owned);
                    break;
                }
                Err(shared) => server = shared,
            }
            if Instant::now() >= expires {
                return Err(RpcError::new(
                    "SHUTDOWN_TIMEOUT",
                    "Fixture server handles have not drained",
                ));
            }
            thread::sleep(Duration::from_millis(2));
        }
        // Request/disconnect workers may still own Inner after Server drops.
        // A data directory is never removed: wait for this binding's socket inode to go instead.
        if data_dir {
            while fs::symlink_metadata(&socket)
                .is_ok_and(|meta| (meta.dev(), meta.ino()) == identity)
            {
                if Instant::now() >= expires {
                    return Err(RpcError::new(
                        "SHUTDOWN_TIMEOUT",
                        "Data directory socket cleanup has not finished",
                    ));
                }
                thread::sleep(Duration::from_millis(2));
            }
            return Ok(());
        }
        // Wait for the actual temporary-profile destructor, not just refcount 0.
        while profile.try_exists()? {
            if Instant::now() >= expires {
                return Err(RpcError::new(
                    "SHUTDOWN_TIMEOUT",
                    "Fixture profile cleanup has not finished",
                ));
            }
            thread::sleep(Duration::from_millis(2));
        }
        Ok(())
    }
}
impl Drop for Server {
    fn drop(&mut self) {
        if self.shutdown().is_err() {
            self.inner.stopped.store(true, Ordering::Release);
            let clients: Vec<_> = self
                .inner
                .clients
                .lock()
                .unwrap()
                .values()
                .cloned()
                .collect();
            for client in clients {
                client.disconnect(DisconnectReason::ForcedServerDrop);
            }
        }
        if let Some(acceptor) = self.acceptor.take() {
            let _ = acceptor.join();
        }
    }
}

/// What a server is bound for: a fresh temporary profile, or a data directory this process owns.
enum Endpoint {
    Isolated(IsolatedProfile),
    DataDir(DataDirEndpoint),
}
impl Endpoint {
    fn path(&self) -> &Path {
        match self {
            Self::Isolated(profile) => profile.path(),
            Self::DataDir(endpoint) => endpoint.path(),
        }
    }
    fn socket_path(&self) -> &Path {
        match self {
            Self::Isolated(profile) => profile.socket_path(),
            Self::DataDir(endpoint) => endpoint.socket_path(),
        }
    }
}

struct Inner {
    profile: Endpoint,
    socket_identity: (u64, u64),
    config: Config,
    handler: Arc<dyn Handler>,
    token: Option<String>,
    clients: Mutex<HashMap<u64, Arc<Client>>>,
    next_client: AtomicU64,
    sequence: AtomicU64,
    publication: Mutex<()>,
    closing: AtomicBool,
    stopped: AtomicBool,
    active: Mutex<usize>,
    drained: Condvar,
    shutdown_lock: Mutex<()>,
    diagnostics: Counters,
}
impl Inner {
    fn shutdown(
        self: &Arc<Self>,
        acknowledgement: Option<(&Client, &Value)>,
    ) -> Result<(), RpcError> {
        self.shutdown_with(acknowledgement, false)
    }
    fn shutdown_with(
        self: &Arc<Self>,
        acknowledgement: Option<(&Client, &Value)>,
        launcher_lost: bool,
    ) -> Result<(), RpcError> {
        let _exclusive = self.shutdown_lock.lock().unwrap();
        if self.stopped.load(Ordering::Acquire) {
            return Ok(());
        }
        self.closing.store(true, Ordering::Release);
        self.handler.begin_shutdown();
        let expires = Instant::now() + self.config.shutdown_timeout;
        let mut active = self.active.lock().unwrap();
        while *active != 0 {
            let remaining = expires.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return Err(RpcError::new(
                    "SHUTDOWN_TIMEOUT",
                    "Accepted commands have not drained; the server remains closing",
                ));
            }
            active = self.drained.wait_timeout(active, remaining).unwrap().0;
        }
        drop(active);
        let shutdown = if launcher_lost {
            self.handler.shutdown_after_launcher_loss()
        } else {
            self.handler.shutdown_attempt()
        };
        match shutdown {
            Ok(()) => {}
            Err(ShutdownError::Refused(error)) => {
                self.closing.store(false, Ordering::Release);
                return Err(error);
            }
            Err(ShutdownError::Incomplete(error)) => return Err(error),
        }
        // Owner shutdown is irreversible. Notification delivery cannot leave
        // this server admitting stop retries against an already-stopped owner.
        self.stopped.store(true, Ordering::Release);
        let acknowledgement = acknowledgement.map_or(Ok(()), |(client, id)| {
            client.send(&json!({"v":VERSION,"id":id,"result":{"stopping":true}}))
        });
        let notification = EventSink {
            inner: Arc::downgrade(self),
        }
        .emit("daemon:stopping", json!({}));
        let clients: Vec<_> = self.clients.lock().unwrap().values().cloned().collect();
        for client in clients {
            client.end(DisconnectReason::GracefulShutdown);
        }
        let flush_deadline = Instant::now() + Duration::from_secs(2);
        while !self.clients.lock().unwrap().is_empty() && Instant::now() < flush_deadline {
            thread::sleep(Duration::from_millis(5));
        }
        acknowledgement.and(notification.map(|_| ()))
    }
}
impl Drop for Inner {
    fn drop(&mut self) {
        // Delete only this binding's inode; never remove an endpoint installed by another process.
        if let Ok(meta) = fs::symlink_metadata(self.profile.socket_path()) {
            if (meta.dev(), meta.ino()) == self.socket_identity {
                let _ = fs::remove_file(self.profile.socket_path());
            }
        }
    }
}

// The listening socket stays nonblocking. Retries allocate no history and sleep
// at most 250 ms, so stopping the server also bounds acceptor join latency.
fn accept_retry_delay(error: &std::io::Error, backoff: &mut Duration) -> Option<Duration> {
    use std::io::ErrorKind;
    if error.kind() == ErrorKind::WouldBlock {
        *backoff = Duration::from_millis(10);
        return Some(Duration::from_millis(5));
    }
    if matches!(
        error.kind(),
        ErrorKind::Interrupted | ErrorKind::ConnectionAborted
    ) {
        return Some(Duration::from_millis(5));
    }
    if matches!(
        error.raw_os_error(),
        Some(libc::EMFILE | libc::ENFILE | libc::ENOBUFS | libc::ENOMEM)
    ) {
        let delay = *backoff;
        *backoff = (*backoff * 2).min(Duration::from_millis(250));
        return Some(delay);
    }
    None
}
fn accept_loop(
    accepting: Arc<Inner>,
    mut accept: impl FnMut() -> std::io::Result<UnixStream>,
    mut sleep: impl FnMut(Duration),
    mut report: impl FnMut(&'static str),
) {
    let mut backoff = Duration::from_millis(10);
    let mut last_sweep = Instant::now();
    while !accepting.stopped.load(Ordering::Acquire) {
        if last_sweep.elapsed() >= Duration::from_millis(100) {
            let clients: Vec<_> = accepting
                .clients
                .lock()
                .unwrap()
                .values()
                .cloned()
                .collect();
            for client in clients {
                client.pages.lock().unwrap().expire();
            }
            last_sweep = Instant::now();
        }
        match accept() {
            Ok(socket) => {
                backoff = Duration::from_millis(10);
                let clients = accepting.clients.lock().unwrap();
                let full = clients.len() >= accepting.config.max_clients
                    || (accepting.config.require_authentication
                        && clients
                            .values()
                            .filter(|client| !client.authenticated.load(Ordering::Acquire))
                            .count()
                            >= 32);
                drop(clients);
                if full {
                    increment(&accepting.diagnostics.admission_capacity);
                    let _ = socket.shutdown(Shutdown::Both);
                    continue;
                }
                if assert_same_user(&socket).is_err() {
                    increment(&accepting.diagnostics.admission_peer_credentials);
                    let _ = socket.shutdown(Shutdown::Both);
                    continue;
                }
                if Client::start(socket, &accepting).is_err() {
                    increment(&accepting.diagnostics.admission_setup_io);
                }
            }
            Err(error) => {
                if error.kind() != std::io::ErrorKind::WouldBlock {
                    increment(&accepting.diagnostics.listener_accept_io);
                }
                if let Some(delay) = accept_retry_delay(&error, &mut backoff) {
                    if error.kind() != std::io::ErrorKind::WouldBlock {
                        increment(&accepting.diagnostics.listener_retry_io);
                    }
                    sleep(delay);
                } else {
                    accepting
                        .diagnostics
                        .listener_failed
                        .store(true, Ordering::Release);
                    report("isolated wire listener stopped after a non-retryable accept error; inspect daemon:status.diagnostics.wire");
                    break;
                }
            }
        }
    }
}

fn write_reason(kind: std::io::ErrorKind) -> DisconnectReason {
    match kind {
        std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock => {
            DisconnectReason::WriteTimeout
        }
        _ => DisconnectReason::WriteIo,
    }
}
fn read_reason(error: &RpcError) -> DisconnectReason {
    if error.code == "IO_ERROR" {
        DisconnectReason::ReadIo
    } else {
        DisconnectReason::InvalidFrame
    }
}

enum Outbound {
    Frame(Vec<u8>, Option<(String, u64)>),
    End,
}
struct Client {
    id: u64,
    inner: Weak<Inner>,
    socket: UnixStream,
    outgoing: SyncSender<Outbound>,
    queued_bytes: AtomicUsize,
    closed: AtomicBool,
    close_reason: AtomicU8,
    error_reply_failed: AtomicBool,
    authenticated: AtomicBool,
    view: Mutex<ClientView>,
    form: Mutex<Option<Form>>,
    inflight: Mutex<HashMap<String, u64>>,
    next_request: AtomicU64,
    pages: Mutex<Pages>,
}
impl Client {
    fn start(socket: UnixStream, inner: &Arc<Inner>) -> Result<(), RpcError> {
        // macOS inherits the listener's nonblocking flag on accept; reader threads use blocking I/O.
        socket.set_nonblocking(false)?;
        socket.set_write_timeout(Some(Duration::from_secs(1)))?;
        let writer = socket.try_clone()?;
        let reader = socket.try_clone()?;
        let (outgoing, receiver) = mpsc::sync_channel(64);
        let client = Arc::new(Self {
            id: inner.next_client.fetch_add(1, Ordering::Relaxed) + 1,
            inner: Arc::downgrade(inner),
            socket,
            outgoing,
            queued_bytes: AtomicUsize::new(0),
            closed: AtomicBool::new(false),
            close_reason: AtomicU8::new(0),
            error_reply_failed: AtomicBool::new(false),
            authenticated: AtomicBool::new(!inner.config.require_authentication),
            view: Mutex::new(ClientView::default()),
            form: Mutex::new(None),
            inflight: Mutex::new(HashMap::new()),
            next_request: AtomicU64::new(0),
            pages: Mutex::new(Pages::new(
                inner.config.max_frame_bytes,
                inner.config.page_budget_bytes,
                inner.config.page_ttl,
            )),
        });
        inner
            .clients
            .lock()
            .unwrap()
            .insert(client.id, client.clone());
        let writing = client.clone();
        thread::spawn(move || {
            let mut writer = writer;
            while let Ok(frame) = receiver.recv() {
                match frame {
                    Outbound::Frame(bytes, release) => {
                        if let Some((identity, ticket)) = release {
                            writing.release_request(&identity, ticket);
                        }
                        let sent = writer.write_all(&bytes);
                        writing
                            .queued_bytes
                            .fetch_sub(bytes.len(), Ordering::AcqRel);
                        if let Err(error) = sent {
                            writing.latch_reason(write_reason(error.kind()));
                            break;
                        }
                    }
                    Outbound::End => break,
                }
            }
            writing.disconnect(DisconnectReason::WriterQueueClosed);
        });
        if inner.config.require_authentication {
            let waiting = Arc::downgrade(&client);
            let timeout = inner.config.authentication_timeout;
            thread::spawn(move || {
                thread::sleep(timeout);
                if let Some(client) = waiting.upgrade() {
                    if !client.authenticated.load(Ordering::Acquire) {
                        client.disconnect(DisconnectReason::AuthenticationTimeout);
                    }
                }
            });
        }
        let reading = client.clone();
        let max_frame = inner.config.max_frame_bytes;
        let codec = inner.handler.clone();
        thread::spawn(move || {
            let mut reader = BufReader::new(reader);
            let mut challenge = None;
            loop {
                match read_frame_with(&mut reader, max_frame, |frame| codec.decode_request(frame)) {
                    Ok(Some(request)) => {
                        if !reading.receive(request, &mut challenge) {
                            break;
                        }
                    }
                    Ok(None) => {
                        reading.disconnect(DisconnectReason::PeerEof);
                        break;
                    }
                    Err(error) => {
                        let reason = read_reason(&error);
                        reading.latch_reason(reason);
                        reading.fail(&Value::Null, error);
                        reading.end(reason);
                        break;
                    }
                }
            }
        });
        Ok(())
    }
    fn context(self: &Arc<Self>) -> ClientContext {
        ClientContext {
            client: self.clone(),
            events: EventSink {
                inner: self.inner.clone(),
            },
        }
    }
    fn latch_reason(&self, reason: DisconnectReason) {
        let _ = self.close_reason.compare_exchange(
            0,
            reason as u8,
            Ordering::AcqRel,
            Ordering::Acquire,
        );
    }
    fn disconnect(&self, reason: DisconnectReason) {
        self.latch_reason(reason);
        if self.closed.swap(true, Ordering::AcqRel) {
            return;
        }
        let _ = self.socket.shutdown(Shutdown::Both);
        // Wake an idle writer too; its sender otherwise lives in this same client.
        let _ = self.outgoing.try_send(Outbound::End);
        if let Some(inner) = self.inner.upgrade() {
            inner.diagnostics.record(DisconnectReason::from_tag(
                self.close_reason.load(Ordering::Acquire),
            ));
            inner.clients.lock().unwrap().remove(&self.id);
            inner.handler.disconnected(self.id);
        }
    }
    fn end(&self, reason: DisconnectReason) {
        self.latch_reason(reason);
        if self.outgoing.try_send(Outbound::End).is_err() {
            self.disconnect(reason);
        }
    }
    fn enqueue(&self, bytes: Vec<u8>) -> Result<(), RpcError> {
        self.enqueue_frame(bytes, None)
    }
    fn enqueue_frame(
        &self,
        bytes: Vec<u8>,
        release: Option<(String, u64)>,
    ) -> Result<(), RpcError> {
        let inner = self
            .inner
            .upgrade()
            .ok_or_else(|| RpcError::new("DAEMON_CLOSED", "Server is closed"))?;
        if self.closed.load(Ordering::Acquire) {
            return Err(RpcError::new("DAEMON_CLOSED", "Connection is closed"));
        }
        let size = bytes.len();
        let budget = inner
            .config
            .outgoing_budget_bytes
            .unwrap_or(2 * inner.config.max_frame_bytes);
        if self
            .queued_bytes
            .try_update(Ordering::AcqRel, Ordering::Acquire, |queued| {
                queued.checked_add(size).filter(|total| *total <= budget)
            })
            .is_err()
        {
            self.disconnect(DisconnectReason::OutgoingBytes);
            return Err(RpcError::new("SLOW_CLIENT", "Client write budget exceeded"));
        }
        if let Err(error) = self.outgoing.try_send(Outbound::Frame(bytes, release)) {
            self.queued_bytes.fetch_sub(size, Ordering::AcqRel);
            let reason = match error {
                mpsc::TrySendError::Full(_) => DisconnectReason::OutgoingFrames,
                mpsc::TrySendError::Disconnected(_) => DisconnectReason::WriterQueueClosed,
            };
            self.disconnect(reason);
            return Err(RpcError::new("SLOW_CLIENT", "Client write queue is full"));
        }
        Ok(())
    }
    fn send(&self, value: &Value) -> Result<(), RpcError> {
        let inner = self
            .inner
            .upgrade()
            .ok_or_else(|| RpcError::new("DAEMON_CLOSED", "Server is closed"))?;
        // Envelopes and page fragments are ordinary Unicode. Only the echoed request
        // id has the handler's internal string representation. Do not reinterpret a
        // serialized page fragment, even when it contains a literal marker character.
        let mut fields = value
            .as_object()
            .cloned()
            .ok_or_else(|| RpcError::new("INVALID_RESPONSE", "Expected response envelope"))?;
        let id = fields.remove("id").unwrap_or(Value::Null);
        let mut text = serde_json::to_string(&fields)
            .map_err(|e| RpcError::new("INVALID_RESPONSE", e.to_string()))?;
        text.pop();
        if !fields.is_empty() {
            text.push(',');
        }
        text.push_str("\"id\":");
        text.push_str(&inner.handler.encode_request_id(&id)?);
        text.push_str("}\n");
        if text.len() > inner.config.max_frame_bytes {
            return Err(RpcError::new(
                "FRAME_TOO_LARGE",
                "Response exceeds the local daemon size limit",
            ));
        }
        self.send_encoded(&id, text.into_bytes())
    }
    fn valid_id(&self, id: &Value) -> bool {
        self.inner
            .upgrade()
            .is_some_and(|inner| valid_id_with(id, |s| inner.handler.string_len(s)))
    }
    fn send_encoded(&self, id: &Value, bytes: Vec<u8>) -> Result<(), RpcError> {
        let release = if self.valid_id(id) {
            let identity = request_identity(id);
            self.inflight
                .lock()
                .unwrap()
                .get(&identity)
                .copied()
                .map(|ticket| (identity, ticket))
        } else {
            None
        };
        self.enqueue_frame(bytes, release)
    }
    fn release_request(&self, identity: &str, ticket: u64) {
        let mut inflight = self.inflight.lock().unwrap();
        if inflight.get(identity) == Some(&ticket) {
            inflight.remove(identity);
        }
    }
    fn fail(&self, id: &Value, error: RpcError) {
        if let Err(failure) = self.send(&json!({"v":VERSION,"id":id,"error":error.value()})) {
            if failure.code == "FRAME_TOO_LARGE"
                && self.send(&json!({"v":VERSION,"id":id,"error":{"code":"FRAME_TOO_LARGE","message":"The command error exceeds the frame limit"}})).is_ok() {
                return;
            }
            if !self.error_reply_failed.swap(true, Ordering::AcqRel) {
                if let Some(inner) = self.inner.upgrade() {
                    increment(&inner.diagnostics.error_reply_failures);
                }
            }
            self.disconnect(DisconnectReason::ErrorReplyFailure);
        }
    }
    fn receive(self: &Arc<Self>, request: Value, challenge: &mut Option<(String, String)>) -> bool {
        let Some(inner) = self.inner.upgrade() else {
            return false;
        };
        let id = if self.valid_id(&request["id"]) {
            request["id"].clone()
        } else {
            Value::Null
        };
        if !self.authenticated.load(Ordering::Acquire) {
            let valid = safe_integer(&request["v"]) == Some(VERSION)
                && !id.is_null()
                && request["method"] == "daemon:authenticate"
                && request["args"]
                    .as_array()
                    .is_some_and(|args| args.len() == 1);
            let supplied = &request["args"][0];
            if valid && challenge.is_none() && valid_nonce(&supplied["clientNonce"]) {
                let client_nonce = supplied["clientNonce"].as_str().unwrap().to_string();
                let server_nonce = nonce();
                let proof = proof(
                    inner.token.as_ref().unwrap(),
                    "server",
                    &client_nonce,
                    &server_nonce,
                );
                *challenge = Some((client_nonce, server_nonce.clone()));
                let _ = self.send(&json!({"v":VERSION,"id":id,"result":{"serverNonce":server_nonce,"proof":proof}}));
                return true;
            }
            if valid
                && challenge.as_ref().is_some_and(|(client, server)| {
                    verify_proof(
                        inner.token.as_ref().unwrap(),
                        "client",
                        client,
                        server,
                        &supplied["proof"],
                    )
                })
            {
                self.authenticated.store(true, Ordering::Release);
                let _ = self.send(&json!({"v":VERSION,"id":id,"result":{"authenticated":true}}));
                return true;
            }
            self.latch_reason(DisconnectReason::AuthenticationRejected);
            self.fail(
                &id,
                RpcError::new("UNAUTHORIZED", "Local daemon authentication is required"),
            );
            self.end(DisconnectReason::AuthenticationRejected);
            return false;
        }
        if safe_integer(&request["v"]) != Some(VERSION) {
            self.fail(
                &id,
                RpcError::new("VERSION_MISMATCH", "Local protocol version 1 is required"),
            );
            return true;
        }
        if id.is_null()
            || !request["method"]
                .as_str()
                .is_some_and(|method| inner.handler.string_len(method) <= 128)
            || !request["args"].is_array()
        {
            self.fail(
                &id,
                RpcError::new("INVALID_REQUEST", "Expected id, method and an args array"),
            );
            return true;
        }
        let method = request["method"].as_str().unwrap();
        let stop = method == "daemon:stop";
        // Reserve acceptance under the same lock shutdown drains. Closing cannot race an uncounted accepted command.
        let mut active = inner.active.lock().unwrap();
        if inner.closing.load(Ordering::Acquire) && !stop {
            drop(active);
            self.fail(&id, RpcError::new("CLOSING", "The daemon is closing"));
            return true;
        }
        if *active >= 256 && !stop {
            drop(active);
            self.fail(
                &id,
                RpcError::new(
                    "TOO_MANY_REQUESTS",
                    "The isolated server's global request budget is full",
                ),
            );
            return true;
        }
        let mut inflight = self.inflight.lock().unwrap();
        let identity = request_identity(&id);
        if inflight.len() >= MAX_PENDING || inflight.contains_key(&identity) {
            let reason = if inflight.contains_key(&identity) {
                DisconnectReason::DuplicateId
            } else {
                DisconnectReason::InflightLimit
            };
            self.latch_reason(reason);
            drop(inflight);
            drop(active);
            self.fail(
                &id,
                RpcError::new(
                    "TOO_MANY_REQUESTS",
                    "Request ID is in use or too many requests are pending",
                ),
            );
            self.end(reason);
            return false;
        }
        let ticket = self.next_request.fetch_add(1, Ordering::Relaxed) + 1;
        inflight.insert(identity.clone(), ticket);
        if !stop {
            *active += 1;
        }
        drop(inflight);
        drop(active);
        let client = self.clone();
        thread::spawn(move || {
            let _accepted = Accepted {
                client: client.clone(),
                inner: inner.clone(),
                identity,
                ticket,
                counted: !stop,
            };
            if stop {
                if let Err(error) = inner.shutdown(Some((&client, &id))) {
                    client.fail(&id, error);
                }
                return;
            }
            let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                client.dispatch(&inner, &request)
            }));
            let reply = outcome
                .unwrap_or_else(|_| Err(RpcError::new("COMMAND_FAILED", "Handler panicked")));
            match reply {
                Ok(result) => {
                    if let Err(error) = client.reply(&request, result) {
                        client.fail(&id, error);
                    }
                }
                Err(error) => client.fail(&id, error),
            }
        });
        true
    }
    fn dispatch(self: &Arc<Self>, inner: &Arc<Inner>, request: &Value) -> RpcResult {
        let method = request["method"].as_str().unwrap();
        let args = request["args"].as_array().unwrap();
        let context = self.context();
        let result = match method {
            "daemon:status" => {
                let mut methods = inner.handler.methods();
                methods.extend(
                    [
                        "daemon:status",
                        "daemon:snapshot",
                        "daemon:snapshot-page",
                        "daemon:result-page",
                        "daemon:focus",
                        "chat:set-open",
                        "daemon:stop",
                    ]
                    .map(str::to_string),
                );
                let mut capabilities = vec!["snapshot-pages-v1", "result-pages-v1"];
                if inner.handler.state_epoch().is_some() {
                    methods.push("daemon:state-patches".into());
                    capabilities.extend([
                        "state-patches-v1",
                        "subagent-tails-v1",
                        "archived-subagent-summaries-v1",
                    ]);
                }
                methods.sort();
                methods.dedup();
                match &inner.profile {
                    Endpoint::Isolated(profile) => {
                        json!({"pid":std::process::id(),"version":"rust-owner-wire-isolated-0.1.0","protocolVersion":VERSION,
                            "dataDir":profile.path(),"socketPath":profile.socket_path(),"closing":inner.closing.load(Ordering::Acquire),
                            "capabilities":capabilities,"methods":methods,
                            "diagnostics":{"wire":inner.diagnostics.snapshot().value()}})
                    }
                    // The Node daemon's shape (server.cjs): no diagnostics; they stay readable through
                    // Server::disconnect_diagnostics.
                    Endpoint::DataDir(endpoint) => {
                        json!({"pid":std::process::id(),"version":endpoint.version(),"protocolVersion":VERSION,
                            "dataDir":endpoint.path(),"socketPath":endpoint.socket_path(),"closing":inner.closing.load(Ordering::Acquire),
                            "capabilities":capabilities,"methods":methods})
                    }
                }
            }
            "daemon:snapshot" => {
                let _publication = inner.publication.lock().unwrap();
                let mut snapshot = inner.handler.snapshot(&context)?;
                let object = snapshot.as_object_mut().ok_or_else(|| {
                    RpcError::new("INVALID_RESPONSE", "Handler snapshot must be an object")
                })?;
                let seq = inner.sequence.load(Ordering::Acquire);
                object.insert("eventSeq".into(), json!(seq));
                if args.first().is_some_and(|arg| arg["paged"] == true) {
                    let manifest = self
                        .pages
                        .lock()
                        .unwrap()
                        .capture(inner.handler.encode_result(&self.as_taken(snapshot))?)?;
                    json!({"snapshotId":manifest["pageId"],"pageCount":manifest["pageCount"],"eventSeq":seq})
                } else {
                    snapshot
                }
            }
            "daemon:snapshot-page" | "daemon:result-page" => self.pages.lock().unwrap().page(
                args.first().unwrap_or(&Value::Null),
                args.get(1).unwrap_or(&Value::Null),
            )?,
            "daemon:state-patches" if inner.handler.state_epoch().is_some() => {
                *self.form.lock().unwrap() = Some(Form::of(args.first()));
                json!({"epoch": inner.handler.state_epoch()})
            }
            "daemon:focus" => {
                let focused = args
                    .first()
                    .and_then(|value| value["focused"].as_bool())
                    .ok_or_else(|| RpcError::new("COMMAND_FAILED", "Expected a focused boolean"))?;
                self.view.lock().unwrap().focused = focused;
                inner.handler.view_changed(&context)?;
                if focused {
                    inner.handler.focused(&context)?;
                }
                Value::Null
            }
            "chat:set-open" => {
                self.view.lock().unwrap().chat_id =
                    args.first().and_then(Value::as_str).map(str::to_string);
                inner.handler.view_changed(&context)?;
                inner.handler.chat_opened(&context)?;
                Value::Null
            }
            "project:current" if context.view().project_path.is_some() => inner.handler.invoke(
                "project:snapshot",
                &[json!(context.view().project_path.unwrap())],
                &context,
            )?,
            _ if inner
                .handler
                .methods()
                .iter()
                .any(|registered| registered == method) =>
            {
                inner.handler.invoke(method, args, &context)?
            }
            _ => {
                return Err(RpcError::new(
                    "COMMAND_FAILED",
                    format!("Unknown command: {method}"),
                ))
            }
        };
        let mut view = self.view.lock().unwrap();
        if method == "link:open" {
            if let Some(id) = result["link"]["id"].as_str() {
                view.link_id = Some(id.into());
                view.project_path = None;
            }
        } else if matches!(
            method,
            "project:open"
                | "project:current"
                | "project:switch"
                | "canvas:open-project"
                | "onboarding:create"
                | "onboarding:clone"
                | "onboarding:init-git"
        ) || (method == "project:read" && args.get(1).is_some_and(Value::is_object))
        {
            if let Some(path) = result["path"].as_str() {
                view.project_path = Some(path.into());
                view.link_id = None;
            }
        }
        Ok(result)
    }
    /// server.cjs `leanResult`: the states a reply carries, in the form this client asked for.
    fn as_taken(&self, result: Value) -> Value {
        match *self.form.lock().unwrap() {
            Some(form) => form.result(result),
            None => result,
        }
    }
    fn reply(&self, request: &Value, result: Value) -> Result<(), RpcError> {
        let inner = self
            .inner
            .upgrade()
            .ok_or_else(|| RpcError::new("DAEMON_CLOSED", "Server is closed"))?;
        let method = request["method"].as_str().unwrap();
        // A fragment is already serialized JSON text; interpreting it again can corrupt string boundaries.
        if matches!(method, "daemon:result-page" | "daemon:snapshot-page") {
            return self.send(&json!({"v":VERSION,"id":request["id"],"result":result}));
        }
        let result = self.as_taken(result);
        let text = inner.handler.encode_result(&result)?;
        if text.contains(['\n', '\r']) {
            return Err(RpcError::new(
                "INVALID_RESPONSE",
                "Encoded result must fit one JSON line",
            ));
        }
        if request["pages"] == true && text.len() > inner.config.max_frame_bytes / 4 {
            let pages = self.pages.lock().unwrap().capture(text)?;
            self.send(&json!({"v":VERSION,"id":request["id"],"pages":pages}))
        } else {
            let frame = format!(
                "{{\"v\":{VERSION},\"id\":{},\"result\":{text}}}\n",
                inner.handler.encode_request_id(&request["id"])?
            )
            .into_bytes();
            if frame.len() > inner.config.max_frame_bytes {
                return Err(RpcError::new(
                    "FRAME_TOO_LARGE",
                    "Response exceeds the local daemon size limit",
                ));
            }
            self.send_encoded(&request["id"], frame)
        }
    }
}
struct Accepted {
    client: Arc<Client>,
    inner: Arc<Inner>,
    identity: String,
    ticket: u64,
    counted: bool,
}
impl Drop for Accepted {
    fn drop(&mut self) {
        self.client.release_request(&self.identity, self.ticket);
        if self.counted {
            *self.inner.active.lock().unwrap() -= 1;
            self.inner.drained.notify_all();
        }
    }
}
fn request_identity(id: &Value) -> String {
    id.as_str().map_or_else(
        || format!("n:{}", safe_integer(id).unwrap()),
        |id| format!("s:{id}"),
    )
}
fn nonce() -> String {
    let mut bytes = [0; 32];
    OsRng.fill_bytes(&mut bytes);
    hex::encode(bytes)
}
fn valid_nonce(value: &Value) -> bool {
    value.as_str().is_some_and(|value| {
        value.len() == 64
            && value
                .bytes()
                .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    })
}
fn proof(token: &str, role: &str, client: &str, server: &str) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(token.as_bytes()).unwrap();
    mac.update(format!("{role}:{client}:{server}").as_bytes());
    hex::encode(mac.finalize().into_bytes())
}
fn verify_proof(token: &str, role: &str, client: &str, server: &str, supplied: &Value) -> bool {
    if !valid_nonce(supplied) {
        return false;
    }
    let Some(supplied) = supplied.as_str().and_then(|value| hex::decode(value).ok()) else {
        return false;
    };
    let mut mac = Hmac::<Sha256>::new_from_slice(token.as_bytes()).unwrap();
    mac.update(format!("{role}:{client}:{server}").as_bytes());
    mac.verify_slice(&supplied).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Empty;
    impl Handler for Empty {
        fn methods(&self) -> Vec<String> {
            vec![]
        }
        fn invoke(&self, _: &str, _: &[Value], _: &ClientContext) -> RpcResult {
            Err(RpcError::new("NOT_IMPLEMENTED", "No fixture services"))
        }
        fn snapshot(&self, _: &ClientContext) -> RpcResult {
            Ok(json!({}))
        }
    }
    #[test]
    fn bind_refuses_to_unlink_an_existing_endpoint() {
        let profile = IsolatedProfile::create().unwrap();
        let socket = profile.socket_path().to_path_buf();
        fs::write(&socket, "sentinel").unwrap();
        assert!(Server::bind(profile, Arc::new(Empty), Config::default()).is_err());
        assert_eq!(fs::read_to_string(&socket).unwrap(), "sentinel");
        fs::remove_file(socket).unwrap();
    }
    #[test]
    fn cleanup_never_unlinks_a_replaced_socket() {
        let server = Server::bind(
            IsolatedProfile::create().unwrap(),
            Arc::new(Empty),
            Config::default(),
        )
        .unwrap();
        let socket = server.socket_path().to_path_buf();
        fs::remove_file(&socket).unwrap();
        fs::write(&socket, "replacement").unwrap();
        server.shutdown().unwrap();
        drop(server);
        assert_eq!(fs::read_to_string(&socket).unwrap(), "replacement");
        fs::remove_file(socket).unwrap();
    }
    #[test]
    fn launcher_loss_is_separate_from_busy_stop_and_never_acknowledges_failed_cleanup() {
        struct Owned {
            loss_calls: AtomicUsize,
        }
        impl Handler for Owned {
            fn methods(&self) -> Vec<String> {
                vec![]
            }
            fn invoke(&self, _: &str, _: &[Value], _: &ClientContext) -> RpcResult {
                Ok(Value::Null)
            }
            fn snapshot(&self, _: &ClientContext) -> RpcResult {
                Ok(json!({}))
            }
            fn shutdown_attempt(&self) -> Result<(), ShutdownError> {
                Err(ShutdownError::Refused(RpcError::new(
                    "BUSY",
                    "An active turn remains",
                )))
            }
            fn shutdown_after_launcher_loss(&self) -> Result<(), ShutdownError> {
                match self.loss_calls.fetch_add(1, Ordering::AcqRel) {
                    0 => Err(ShutdownError::Incomplete(RpcError::new(
                        "QUIT_PENDING",
                        "Native child still retained",
                    ))),
                    1 => Err(ShutdownError::Incomplete(RpcError::new(
                        "SAVE_FAILED",
                        "Exact owner save failure",
                    ))),
                    _ => Ok(()),
                }
            }
        }
        let handler = Arc::new(Owned {
            loss_calls: AtomicUsize::new(0),
        });
        let server = Server::bind(
            IsolatedProfile::create().unwrap(),
            handler.clone(),
            Config::default(),
        )
        .unwrap();
        assert_eq!(server.shutdown().unwrap_err().code, "BUSY");
        assert!(!server.inner.closing.load(Ordering::Acquire));
        assert_eq!(handler.loss_calls.load(Ordering::Acquire), 0);
        assert_eq!(
            server.shutdown_after_launcher_loss().unwrap_err().code,
            "QUIT_PENDING"
        );
        assert!(server.inner.closing.load(Ordering::Acquire));
        assert!(!server.is_stopped());
        assert!(server.socket_path().exists());
        let failed = server.shutdown_after_launcher_loss().unwrap_err();
        assert_eq!(failed.code, "SAVE_FAILED");
        assert_eq!(failed.message, "Exact owner save failure");
        assert!(!server.is_stopped());
        assert!(server.socket_path().exists());
        server.shutdown_after_launcher_loss().unwrap();
        assert!(server.is_stopped());
        assert_eq!(handler.loss_calls.load(Ordering::Acquire), 3);
    }
    #[test]
    fn failed_shutdown_preserves_listener_for_explicit_retry() {
        struct Recover {
            fail: AtomicBool,
        }
        impl Handler for Recover {
            fn methods(&self) -> Vec<String> {
                vec![]
            }
            fn invoke(&self, _: &str, _: &[Value], _: &ClientContext) -> RpcResult {
                Ok(Value::Null)
            }
            fn snapshot(&self, _: &ClientContext) -> RpcResult {
                Ok(json!({}))
            }
            fn shutdown(&self) -> RpcResult {
                if self.fail.swap(false, Ordering::AcqRel) {
                    Err(RpcError::new("SAVE_FAILED", "Fixture save failed"))
                } else {
                    Ok(Value::Null)
                }
            }
        }
        let server = Server::bind(
            IsolatedProfile::create().unwrap(),
            Arc::new(Recover {
                fail: AtomicBool::new(true),
            }),
            Config::default(),
        )
        .unwrap();
        assert_eq!(server.shutdown().unwrap_err().code, "SAVE_FAILED");
        assert!(!server.is_stopped());
        assert!(UnixStream::connect(server.socket_path()).is_ok());
        server.shutdown().unwrap();
        assert!(server.is_stopped());
    }
    #[test]
    fn notification_failure_cannot_strand_a_successfully_stopped_owner() {
        struct Closing {
            calls: AtomicUsize,
            fail_event: bool,
        }
        impl Handler for Closing {
            fn methods(&self) -> Vec<String> {
                vec![]
            }
            fn invoke(&self, _: &str, _: &[Value], _: &ClientContext) -> RpcResult {
                Ok(Value::Null)
            }
            fn snapshot(&self, _: &ClientContext) -> RpcResult {
                Ok(json!({}))
            }
            fn encode_result(&self, value: &Value) -> Result<String, RpcError> {
                if self.fail_event {
                    Err(RpcError::new("ENCODE_FAILED", "Fixture event failure"))
                } else {
                    Ok(value.to_string())
                }
            }
            fn shutdown(&self) -> RpcResult {
                self.calls.fetch_add(1, Ordering::AcqRel);
                Ok(Value::Null)
            }
        }
        for fail_event in [false, true] {
            let handler = Arc::new(Closing {
                calls: AtomicUsize::new(0),
                fail_event,
            });
            let server = Server::bind(
                IsolatedProfile::create().unwrap(),
                handler.clone(),
                Config::default(),
            )
            .unwrap();
            let path = server.profile_path().to_path_buf();
            let (peer, socket) = UnixStream::pair().unwrap();
            Client::start(socket, &server.inner).unwrap();
            let client = server
                .inner
                .clients
                .lock()
                .unwrap()
                .values()
                .next()
                .unwrap()
                .clone();
            let result = if fail_event {
                server.shutdown()
            } else {
                // Guaranteed failed acknowledgement; no OS scheduling race.
                client.disconnect(DisconnectReason::HandlerRequested);
                server.inner.shutdown(Some((&client, &json!(1))))
            };
            assert!(result.is_err());
            assert!(server.is_stopped());
            assert!(server.inner.clients.lock().unwrap().is_empty());
            server.shutdown().unwrap();
            assert_eq!(handler.calls.load(Ordering::Acquire), 1);
            drop(client);
            drop(peer);
            Server::finish(Arc::new(server)).unwrap();
            assert!(!path.exists());
        }
    }
    #[test]
    fn only_explicit_shutdown_refusal_reopens_wire_admission() {
        use std::io::BufRead;
        struct RefusalThenFailure(AtomicUsize);
        impl Handler for RefusalThenFailure {
            fn methods(&self) -> Vec<String> {
                vec!["probe".into()]
            }
            fn invoke(&self, _: &str, _: &[Value], _: &ClientContext) -> RpcResult {
                Ok(json!("admitted"))
            }
            fn snapshot(&self, _: &ClientContext) -> RpcResult {
                Ok(json!({}))
            }
            fn shutdown_attempt(&self) -> Result<(), ShutdownError> {
                match self.0.fetch_add(1, Ordering::AcqRel) {
                    0 => Err(ShutdownError::Refused(RpcError::new("BUSY", "Preparing"))),
                    1 => Err(ShutdownError::Incomplete(RpcError::new(
                        "SAVE_FAILED",
                        "Save failed",
                    ))),
                    _ => Ok(()),
                }
            }
        }
        let server = Server::bind(
            IsolatedProfile::create().unwrap(),
            Arc::new(RefusalThenFailure(AtomicUsize::new(0))),
            Config {
                require_authentication: false,
                ..Config::default()
            },
        )
        .unwrap();
        let mut client = UnixStream::connect(server.socket_path()).unwrap();
        client
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        let mut reader = BufReader::new(client.try_clone().unwrap());
        let mut probe = |id: u64| {
            writeln!(
                client,
                "{}",
                json!({"v":1,"id":id,"method":"probe","args":[]})
            )
            .unwrap();
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            serde_json::from_str::<Value>(&line).unwrap()
        };
        assert_eq!(server.shutdown().unwrap_err().code, "BUSY");
        assert_eq!(probe(1)["result"], "admitted");
        assert_eq!(server.shutdown().unwrap_err().code, "SAVE_FAILED");
        assert_eq!(probe(2)["error"]["code"], "CLOSING");
        server.shutdown().unwrap();
        assert!(server.is_stopped());
    }
    #[test]
    fn forced_server_drop_preserves_profile_until_last_worker_lease() {
        struct Pending;
        impl Handler for Pending {
            fn methods(&self) -> Vec<String> {
                vec![]
            }
            fn invoke(&self, _: &str, _: &[Value], _: &ClientContext) -> RpcResult {
                Ok(Value::Null)
            }
            fn snapshot(&self, _: &ClientContext) -> RpcResult {
                Ok(json!({}))
            }
            fn shutdown(&self) -> RpcResult {
                Err(RpcError::new("QUIT_PENDING", "Worker is still running"))
            }
        }
        let profile = IsolatedProfile::create().unwrap();
        let lease = profile.lease();
        let path = lease.path().to_path_buf();
        let sentinel = path.join("worker-state");
        fs::write(&sentinel, "pending").unwrap();
        let worker_lease = lease.clone();
        let (release, wait) = std::sync::mpsc::channel();
        let worker = thread::spawn(move || {
            wait.recv().unwrap();
            assert_eq!(
                fs::read_to_string(worker_lease.path().join("worker-state")).unwrap(),
                "pending"
            );
            // Unwinding also releases the lease, after local cleanup.
            panic!("fixture worker unwind");
        });
        let handler = Arc::new(Pending);
        let server = Server::bind(profile, handler.clone(), Config::default()).unwrap();
        let socket = server.socket_path().to_path_buf();
        drop(server);
        assert!(!socket.exists());
        assert!(sentinel.exists());
        drop(lease);
        assert!(sentinel.exists());
        release.send(()).unwrap();
        assert!(worker.join().is_err());
        // An unrelated retained handler Arc cannot shorten or prolong the lease.
        assert!(!path.exists());
        drop(handler);
    }
    #[test]
    fn stalled_client_is_disconnected_at_the_write_budget() {
        let server = Server::bind(
            IsolatedProfile::create().unwrap(),
            Arc::new(Empty),
            Config {
                max_frame_bytes: 1024,
                ..Config::default()
            },
        )
        .unwrap();
        let _unread = UnixStream::connect(server.socket_path()).unwrap();
        let until = Instant::now() + Duration::from_secs(2);
        let client = loop {
            if let Some(client) = server
                .inner
                .clients
                .lock()
                .unwrap()
                .values()
                .next()
                .cloned()
            {
                break client;
            }
            assert!(Instant::now() < until);
            thread::sleep(Duration::from_millis(2));
        };
        for _ in 0..10000 {
            server
                .events()
                .emit("fixture:backpressure", json!({"text":"x".repeat(700)}))
                .unwrap();
            if client.closed.load(Ordering::Acquire) {
                break;
            }
        }
        assert!(
            client.closed.load(Ordering::Acquire),
            "a client that never reads must not accumulate unbounded output"
        );
        assert!(client.queued_bytes.load(Ordering::Acquire) <= 2048);
        server.shutdown().unwrap();
    }

    // No writer consumes this queue, so admission boundaries don't depend on socket scheduling.
    fn unwritten_client(server: &Server) -> (Client, mpsc::Receiver<Outbound>, UnixStream) {
        let (socket, peer) = UnixStream::pair().unwrap();
        let (outgoing, receiver) = mpsc::sync_channel(64);
        let config = &server.inner.config;
        (
            Client {
                id: u64::MAX,
                inner: Arc::downgrade(&server.inner),
                socket,
                outgoing,
                queued_bytes: AtomicUsize::new(0),
                closed: AtomicBool::new(false),
                close_reason: AtomicU8::new(0),
                error_reply_failed: AtomicBool::new(false),
                authenticated: AtomicBool::new(true),
                view: Mutex::new(ClientView::default()),
                form: Mutex::new(None),
                inflight: Mutex::new(HashMap::new()),
                next_request: AtomicU64::new(0),
                pages: Mutex::new(Pages::new(
                    config.max_frame_bytes,
                    config.page_budget_bytes,
                    config.page_ttl,
                )),
            },
            receiver,
            peer,
        )
    }

    #[test]
    fn outgoing_byte_budget_is_independent_of_frame_limit_and_exact() {
        for configured in [None, Some(128 * 1024)] {
            let server = Server::bind(
                IsolatedProfile::create().unwrap(),
                Arc::new(Empty),
                Config {
                    max_frame_bytes: 4096,
                    outgoing_budget_bytes: configured,
                    ..Config::default()
                },
            )
            .unwrap();
            let (client, receiver, _peer) = unwritten_client(&server);
            assert_eq!(
                client
                    .send(&json!({"text": "x".repeat(4096)}))
                    .unwrap_err()
                    .code,
                "FRAME_TOO_LARGE"
            );
            assert_eq!(client.queued_bytes.load(Ordering::Acquire), 0);
            let budget = configured.unwrap_or(8192);
            for _ in 0..budget / 4096 {
                client.enqueue(vec![0; 4096]).unwrap();
            }
            assert_eq!(client.queued_bytes.load(Ordering::Acquire), budget);
            assert_eq!(client.enqueue(vec![0]).unwrap_err().code, "SLOW_CLIENT");
            assert_eq!(client.queued_bytes.load(Ordering::Acquire), budget);
            assert_eq!(
                receiver
                    .try_iter()
                    .filter(|frame| matches!(frame, Outbound::Frame(..)))
                    .count(),
                budget / 4096
            );
            assert!(client.closed.load(Ordering::Acquire));
            assert_eq!(
                server
                    .disconnect_diagnostics()
                    .count(DisconnectReason::OutgoingBytes),
                1
            );
            server.shutdown().unwrap();
        }
    }

    #[test]
    fn larger_byte_budget_still_enforces_the_frame_queue_bound() {
        let server = Server::bind(
            IsolatedProfile::create().unwrap(),
            Arc::new(Empty),
            Config {
                max_frame_bytes: 4096,
                outgoing_budget_bytes: Some(128 * 1024),
                ..Config::default()
            },
        )
        .unwrap();
        let (client, receiver, _peer) = unwritten_client(&server);
        for _ in 0..64 {
            client.enqueue(vec![0]).unwrap();
        }
        assert_eq!(client.enqueue(vec![0]).unwrap_err().code, "SLOW_CLIENT");
        assert_eq!(client.queued_bytes.load(Ordering::Acquire), 64);
        assert_eq!(receiver.try_iter().count(), 64);
        assert_eq!(
            server
                .disconnect_diagnostics()
                .count(DisconnectReason::OutgoingFrames),
            1
        );
        server.shutdown().unwrap();
    }

    fn diagnostic_server(config: Config) -> Server {
        Server::bind(IsolatedProfile::create().unwrap(), Arc::new(Empty), config).unwrap()
    }
    fn await_client(server: &Server) -> Arc<Client> {
        let deadline = Instant::now() + Duration::from_secs(2);
        loop {
            if let Some(client) = server
                .inner
                .clients
                .lock()
                .unwrap()
                .values()
                .next()
                .cloned()
            {
                return client;
            }
            assert!(Instant::now() < deadline, "connection was not admitted");
            thread::sleep(Duration::from_millis(2));
        }
    }
    fn await_reason(server: &Server, reason: DisconnectReason) {
        let deadline = Instant::now() + Duration::from_secs(3);
        while server.disconnect_diagnostics().count(reason) != 1 {
            assert!(
                Instant::now() < deadline,
                "missing {reason:?}: {:?}",
                server.disconnect_diagnostics()
            );
            thread::sleep(Duration::from_millis(2));
        }
    }
    #[test]
    fn first_close_cause_survives_concurrent_teardown_and_is_counted_once() {
        let server = diagnostic_server(Config::default());
        for reason in DisconnectReason::ALL {
            let (client, _receiver, _peer) = unwritten_client(&server);
            let client = Arc::new(client);
            client.latch_reason(reason);
            thread::scope(|scope| {
                for fallback in [
                    DisconnectReason::PeerEof,
                    DisconnectReason::WriteIo,
                    DisconnectReason::ForcedServerDrop,
                ] {
                    let client = client.clone();
                    scope.spawn(move || client.disconnect(fallback));
                }
            });
            assert_eq!(client.close_reason.load(Ordering::Acquire), reason as u8);
            assert_eq!(server.disconnect_diagnostics().count(reason), 1);
        }
        let snapshot = server.disconnect_diagnostics();
        assert_eq!(
            DisconnectReason::ALL
                .iter()
                .map(|r| snapshot.count(*r))
                .sum::<u64>(),
            16
        );
    }
    #[test]
    fn failed_error_reply_is_secondary_and_does_not_replace_policy_cause() {
        let server = diagnostic_server(Config::default());
        let (client, _receiver, _peer) = unwritten_client(&server);
        for _ in 0..64 {
            client.enqueue(vec![0]).unwrap();
        }
        client.latch_reason(DisconnectReason::InvalidFrame);
        client.fail(
            &Value::Null,
            RpcError::new("INVALID_REQUEST", "Fixed invalid frame"),
        );
        client.fail(
            &Value::Null,
            RpcError::new("INVALID_REQUEST", "Fixed duplicate error"),
        );
        let snapshot = server.disconnect_diagnostics();
        assert_eq!(snapshot.count(DisconnectReason::InvalidFrame), 1);
        assert_eq!(snapshot.count(DisconnectReason::OutgoingFrames), 0);
        assert_eq!(snapshot.count(DisconnectReason::ErrorReplyFailure), 0);
        assert_eq!(snapshot.error_reply_failures, 1);
        let (client, receiver, _peer) = unwritten_client(&server);
        drop(receiver);
        assert!(client.enqueue(vec![0]).is_err());
        assert_eq!(
            server
                .disconnect_diagnostics()
                .count(DisconnectReason::WriterQueueClosed),
            1
        );
    }
    #[test]
    fn inflight_and_auth_policy_close_causes_are_latched_before_error_flush() {
        let server = diagnostic_server(Config::default());
        for reason in [
            DisconnectReason::InflightLimit,
            DisconnectReason::DuplicateId,
            DisconnectReason::AuthenticationRejected,
        ] {
            let (client, receiver, _peer) = unwritten_client(&server);
            let client = Arc::new(client);
            match reason {
                DisconnectReason::InflightLimit => {
                    for n in 1..=MAX_PENDING {
                        client
                            .inflight
                            .lock()
                            .unwrap()
                            .insert(request_identity(&json!(n)), n as u64);
                    }
                }
                DisconnectReason::DuplicateId => {
                    client
                        .inflight
                        .lock()
                        .unwrap()
                        .insert(request_identity(&json!(99)), 1);
                }
                _ => client.authenticated.store(false, Ordering::Release),
            }
            assert!(!client.receive(
                json!({"v":1,"id":99,"method":"daemon:status","args":[]}),
                &mut None
            ));
            assert!(matches!(receiver.recv().unwrap(), Outbound::Frame(..)));
            assert!(matches!(receiver.recv().unwrap(), Outbound::End));
            client.disconnect(DisconnectReason::PeerEof);
            assert_eq!(server.disconnect_diagnostics().count(reason), 1);
        }
    }
    #[test]
    fn actual_reader_eof_bad_frames_and_auth_timeout_report_distinct_causes() {
        let server = diagnostic_server(Config::default());
        let peer = UnixStream::connect(server.socket_path()).unwrap();
        let _client = await_client(&server);
        drop(peer);
        await_reason(&server, DisconnectReason::PeerEof);
        let mut peer = UnixStream::connect(server.socket_path()).unwrap();
        let _client = await_client(&server);
        peer.write_all(b"invalid-json\n").unwrap();
        await_reason(&server, DisconnectReason::InvalidFrame);
        drop(peer);
        assert_eq!(
            read_reason(&RpcError::from(std::io::Error::from(
                std::io::ErrorKind::ConnectionReset
            ))),
            DisconnectReason::ReadIo
        );
        assert_eq!(
            write_reason(std::io::ErrorKind::BrokenPipe),
            DisconnectReason::WriteIo
        );
        for kind in [std::io::ErrorKind::WouldBlock, std::io::ErrorKind::TimedOut] {
            assert_eq!(write_reason(kind), DisconnectReason::WriteTimeout);
        }
        let auth = diagnostic_server(Config {
            require_authentication: true,
            authentication_timeout: Duration::from_millis(20),
            ..Config::default()
        });
        let _peer = UnixStream::connect(auth.socket_path()).unwrap();
        await_reason(&auth, DisconnectReason::AuthenticationTimeout);
    }
    #[test]
    fn actual_stalled_writer_reports_timeout_without_changing_write_policy() {
        let server = diagnostic_server(Config::default());
        let _peer = UnixStream::connect(server.socket_path()).unwrap();
        let client = await_client(&server);
        // One frame fits both existing limits, but cannot fit the socket while the peer reads nothing.
        client.enqueue(vec![0; 8 * 1024 * 1024]).unwrap();
        await_reason(&server, DisconnectReason::WriteTimeout);
        assert_eq!(
            server
                .disconnect_diagnostics()
                .count(DisconnectReason::OutgoingBytes),
            0
        );
        assert_eq!(
            server
                .disconnect_diagnostics()
                .count(DisconnectReason::OutgoingFrames),
            0
        );
    }
    #[test]
    fn actual_write_io_and_pre_admission_capacity_have_bounded_counters() {
        let server = diagnostic_server(Config {
            max_clients: 1,
            ..Config::default()
        });
        let _peer = UnixStream::connect(server.socket_path()).unwrap();
        let client = await_client(&server);
        let _rejected = UnixStream::connect(server.socket_path()).unwrap();
        let deadline = Instant::now() + Duration::from_secs(2);
        while server.disconnect_diagnostics().admission_capacity == 0 {
            assert!(Instant::now() < deadline);
            thread::sleep(Duration::from_millis(2));
        }
        assert_eq!(server.disconnect_diagnostics().admission_capacity, 1);
        // Close only the local write direction. The reader remains connected,
        // so EOF cannot win the race against the real failing write syscall.
        client.socket.shutdown(Shutdown::Write).unwrap();
        client.enqueue(vec![0; 16]).unwrap();
        await_reason(&server, DisconnectReason::WriteIo);
        assert_eq!(
            server
                .disconnect_diagnostics()
                .count(DisconnectReason::PeerEof),
            0
        );
    }
    #[test]
    fn forced_drop_records_force_and_encoding_failure_records_secondary_once() {
        struct Refusing;
        impl Handler for Refusing {
            fn methods(&self) -> Vec<String> {
                vec![]
            }
            fn invoke(&self, _: &str, _: &[Value], _: &ClientContext) -> RpcResult {
                Ok(Value::Null)
            }
            fn snapshot(&self, _: &ClientContext) -> RpcResult {
                Ok(json!({}))
            }
            fn shutdown(&self) -> RpcResult {
                Err(RpcError::new("QUIT_PENDING", "Fixed pending owner"))
            }
            fn encode_request_id(&self, _: &Value) -> Result<String, RpcError> {
                Err(RpcError::new("INVALID_RESPONSE", "Fixed encode failure"))
            }
        }
        let server = Server::bind(
            IsolatedProfile::create().unwrap(),
            Arc::new(Refusing),
            Config::default(),
        )
        .unwrap();
        let (client, _receiver, _peer) = unwritten_client(&server);
        client.fail(
            &Value::Null,
            RpcError::new("COMMAND_FAILED", "Fixed handler failure"),
        );
        client.fail(
            &Value::Null,
            RpcError::new("COMMAND_FAILED", "Fixed duplicate failure"),
        );
        assert_eq!(
            server
                .disconnect_diagnostics()
                .count(DisconnectReason::ErrorReplyFailure),
            1
        );
        assert_eq!(server.disconnect_diagnostics().error_reply_failures, 1);
        let _peer = UnixStream::connect(server.socket_path()).unwrap();
        let _client = await_client(&server);
        let retained = server.inner.clone();
        drop(server);
        assert_eq!(
            retained
                .diagnostics
                .snapshot()
                .count(DisconnectReason::ForcedServerDrop),
            1
        );
        assert_eq!(
            retained
                .diagnostics
                .snapshot()
                .count(DisconnectReason::GracefulShutdown),
            0
        );
    }
    #[test]
    fn graceful_shutdown_and_handler_disconnect_have_separate_counts() {
        let server = diagnostic_server(Config::default());
        let _peer = UnixStream::connect(server.socket_path()).unwrap();
        let client = await_client(&server);
        client.context().disconnect();
        await_reason(&server, DisconnectReason::HandlerRequested);
        let _peer2 = UnixStream::connect(server.socket_path()).unwrap();
        let _client2 = await_client(&server);
        server.shutdown().unwrap();
        await_reason(&server, DisconnectReason::GracefulShutdown);
        assert_eq!(
            server
                .disconnect_diagnostics()
                .count(DisconnectReason::ForcedServerDrop),
            0
        );
    }

    #[test]
    fn accept_retry_policy_is_bounded_and_permanent_errors_are_not_retried() {
        for errno in [libc::EMFILE, libc::ENFILE, libc::ENOBUFS, libc::ENOMEM] {
            let mut backoff = Duration::from_millis(10);
            let observed: Vec<_> = (0..9)
                .map(|_| {
                    accept_retry_delay(&std::io::Error::from_raw_os_error(errno), &mut backoff)
                        .unwrap()
                        .as_millis()
                })
                .collect();
            assert_eq!(observed, [10, 20, 40, 80, 160, 250, 250, 250, 250]);
            assert_eq!(
                accept_retry_delay(
                    &std::io::Error::from(std::io::ErrorKind::WouldBlock),
                    &mut backoff
                ),
                Some(Duration::from_millis(5))
            );
            assert_eq!(backoff, Duration::from_millis(10));
        }
        for errno in [libc::EINTR, libc::ECONNABORTED] {
            assert_eq!(
                accept_retry_delay(
                    &std::io::Error::from_raw_os_error(errno),
                    &mut Duration::from_millis(10)
                ),
                Some(Duration::from_millis(5))
            );
        }
        for errno in [libc::EBADF, libc::ENOTSOCK, libc::EINVAL, libc::EACCES] {
            assert_eq!(
                accept_retry_delay(
                    &std::io::Error::from_raw_os_error(errno),
                    &mut Duration::from_millis(10)
                ),
                None
            );
        }
    }
    #[test]
    fn injected_accept_errors_recover_and_serve_later_real_connections() {
        let server = diagnostic_server(Config::default());
        let path = server.profile_path().join("accept-fixture.sock");
        let listener = UnixListener::bind(&path).unwrap();
        listener.set_nonblocking(true).unwrap();
        let inner = server.inner.clone();
        let reports = Arc::new(AtomicUsize::new(0));
        let reports_thread = reports.clone();
        let worker = thread::spawn(move || {
            let mut errors = [
                libc::EINTR,
                libc::ECONNABORTED,
                libc::EMFILE,
                libc::ENFILE,
                libc::ENOBUFS,
                libc::ENOMEM,
            ]
            .into_iter();
            accept_loop(
                inner,
                || match errors.next() {
                    Some(errno) => Err(std::io::Error::from_raw_os_error(errno)),
                    None => listener.accept().map(|(socket, _)| socket),
                },
                thread::sleep,
                |_| {
                    reports_thread.fetch_add(1, Ordering::AcqRel);
                },
            );
        });
        let mut peers = Vec::new();
        for id in 1..=2 {
            let mut peer = UnixStream::connect(&path).unwrap();
            peer.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
            writeln!(
                peer,
                "{}",
                json!({"v":1,"id":id,"method":"daemon:status","args":[]})
            )
            .unwrap();
            let reply = read_frame_with(
                &mut BufReader::new(peer.try_clone().unwrap()),
                MAX_FRAME_BYTES,
                |bytes| {
                    serde_json::from_slice(bytes)
                        .map_err(|_| RpcError::new("INVALID_REQUEST", "Fixed decode failure"))
                },
            )
            .unwrap()
            .unwrap();
            assert_eq!(reply["id"], id);
            assert_eq!(reply["result"]["diagnostics"]["wire"]["listenerRetryIo"], 6);
            assert_eq!(
                reply["result"]["diagnostics"]["wire"]["listenerFailed"],
                false
            );
            peers.push(peer);
        }
        assert_eq!(server.disconnect_diagnostics().listener_accept_io, 6);
        server.shutdown().unwrap();
        worker.join().unwrap();
        assert_eq!(
            reports.load(Ordering::Acquire),
            0,
            "retry loop emits no stderr spam"
        );
        assert_eq!(
            server
                .disconnect_diagnostics()
                .count(DisconnectReason::GracefulShutdown),
            2
        );
    }
    #[test]
    fn persistent_accept_resource_pressure_still_allows_bounded_shutdown() {
        let server = diagnostic_server(Config::default());
        let inner = server.inner.clone();
        let worker = thread::spawn(move || {
            accept_loop(
                inner,
                || Err(std::io::Error::from_raw_os_error(libc::EMFILE)),
                thread::sleep,
                |_| panic!("transient resource pressure must not stop the listener"),
            )
        });
        let deadline = Instant::now() + Duration::from_secs(3);
        while server.disconnect_diagnostics().listener_retry_io < 8 {
            assert!(Instant::now() < deadline);
            thread::sleep(Duration::from_millis(2));
        }
        let started = Instant::now();
        server.shutdown().unwrap();
        worker.join().unwrap();
        assert!(started.elapsed() < Duration::from_secs(1));
        assert!(!server.disconnect_diagnostics().listener_failed);
    }
    #[test]
    fn permanent_accept_error_latches_failure_and_reports_once_without_payloads() {
        let server = diagnostic_server(Config::default());
        let mut calls = 0;
        let mut reports = Vec::new();
        accept_loop(
            server.inner.clone(),
            || {
                calls += 1;
                Err(std::io::Error::from_raw_os_error(libc::EBADF))
            },
            |_| panic!("permanent error must not sleep/retry"),
            |message| reports.push(message),
        );
        assert_eq!(calls, 1);
        assert_eq!(reports.len(), 1);
        assert!(reports[0].len() < 160);
        assert_eq!(server.disconnect_diagnostics().listener_accept_io, 1);
        assert_eq!(server.disconnect_diagnostics().listener_retry_io, 0);
        assert!(server.disconnect_diagnostics().listener_failed);
        assert!(
            !server.is_stopped(),
            "listener failure does not claim that the owner shut down"
        );
        server.shutdown().unwrap();
    }

    #[test]
    fn outgoing_budget_configuration_rejects_undersized_or_unbounded_limits() {
        for budget in [0, 4096, 2 * MAX_FRAME_BYTES + 1, usize::MAX] {
            let result = Server::bind(
                IsolatedProfile::create().unwrap(),
                Arc::new(Empty),
                Config {
                    max_frame_bytes: 4096,
                    outgoing_budget_bytes: Some(budget),
                    ..Config::default()
                },
            );
            assert!(matches!(result, Err(error) if error.code == "INVALID_CONFIG"));
        }
    }
    #[test]
    fn executable_finish_waits_for_server_and_request_owners_before_cleanup() {
        let server = Arc::new(
            Server::bind(
                IsolatedProfile::create().unwrap(),
                Arc::new(Empty),
                Config::default(),
            )
            .unwrap(),
        );
        let profile = server.profile_path().to_owned();
        let outer = server.clone();
        let inner = server.inner.clone();
        let releasing = thread::spawn(move || {
            thread::sleep(Duration::from_millis(40));
            drop(outer);
            thread::sleep(Duration::from_millis(40));
            drop(inner);
        });
        Server::finish(server).unwrap();
        assert!(!profile.exists());
        releasing.join().unwrap();
    }
    #[test]
    fn data_dir_endpoint_binds_the_node_socket_reports_node_status_and_keeps_the_directory() {
        use std::io::{BufRead, BufReader};
        let base = tempfile::tempdir().unwrap();
        let data = base.path().join("profile");
        fs::create_dir(&data).unwrap();
        fs::create_dir(data.join("runtime.lock")).unwrap();
        fs::write(
            data.join("runtime.lock/owner.json"),
            json!({"pid": std::process::id(), "token": "tok"}).to_string(),
        )
        .unwrap();
        let endpoint = DataDirEndpoint::claim(&data, "tok", "9.9.9-test").unwrap();
        let socket = crate::socket_path_for(&data).unwrap();
        assert_eq!(endpoint.socket_path(), socket);
        // A crashed owner's socket is replaced; authentication is refused on this endpoint.
        crate::data_dir::prepare_socket_directory(socket.parent().unwrap()).unwrap();
        drop(std::os::unix::net::UnixListener::bind(&socket).unwrap());
        let refused = Server::bind_data_dir(
            DataDirEndpoint::claim(&data, "tok", "9.9.9-test").unwrap(),
            Arc::new(Empty),
            Config {
                require_authentication: true,
                ..Config::default()
            },
        );
        assert_eq!(refused.err().unwrap().code, "INVALID_CONFIG");
        let server =
            Arc::new(Server::bind_data_dir(endpoint, Arc::new(Empty), Config::default()).unwrap());
        let meta = fs::symlink_metadata(&socket).unwrap();
        assert_eq!(meta.mode() & 0o777, 0o600);
        let mut peer = UnixStream::connect(&socket).unwrap();
        peer.write_all(b"{\"v\":1,\"id\":1,\"method\":\"daemon:status\",\"args\":[]}\n")
            .unwrap();
        let mut line = String::new();
        BufReader::new(peer.try_clone().unwrap())
            .read_line(&mut line)
            .unwrap();
        let status: Value = serde_json::from_str(&line).unwrap();
        let result = &status["result"];
        let keys: Vec<_> = result.as_object().unwrap().keys().cloned().collect();
        assert_eq!(
            keys,
            [
                "pid",
                "version",
                "protocolVersion",
                "dataDir",
                "socketPath",
                "closing",
                "capabilities",
                "methods"
            ]
        );
        assert_eq!(result["version"], "9.9.9-test");
        assert_eq!(result["dataDir"], json!(fs::canonicalize(&data).unwrap()));
        assert_eq!(result["socketPath"], json!(socket));
        drop(peer);
        Server::finish(server).unwrap();
        assert!(fs::symlink_metadata(&socket).is_err());
        assert!(data.join("runtime.lock/owner.json").is_file());
    }
}
