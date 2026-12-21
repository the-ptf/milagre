//! Protocol-v1 framing and paging adapted from rust-desktop/src/transport.rs.
use crate::{
    notify::Queue, protocol, Authority, ClientOptions, Error, Hello, Hydration, Notice, Result,
    RuntimeSnapshot, SnapshotReceipt,
};
use serde_json::{json, Value};
use std::{
    collections::BTreeSet,
    io::{Read, Write},
    os::{fd::AsRawFd, unix::net::UnixStream},
    sync::Arc,
    time::{Duration, Instant},
};

const JS_MAX: u64 = 9_007_199_254_740_991;
const READ_BYTES: usize = 64 * 1024;
const RECEIVE_BUFFER: libc::c_int = 256 * 1024;
const KEPT_INPUT: usize = 1024 * 1024;
const EVENT_PREFIX: &[u8] = b"{\"v\":1,\"event\":";

pub(crate) struct Engine {
    stream: UnixStream,
    jobs: UnixStream,
    input: Vec<u8>,
    scanned: usize,
    pub(crate) options: ClientOptions,
    pub(crate) authority: Arc<Authority>,
    pub(crate) notices: Arc<Queue>,
    pub(crate) connection: u64,
    next_id: u64,
    last_wire_seq: Option<u64>,
    capabilities: BTreeSet<String>,
    methods: BTreeSet<String>,
    generation: u64,
    accepted_generation: u64,
    accepted_watermark: Option<u64>,
    #[cfg(test)]
    pub(crate) page_deadline: Option<Instant>,
}
impl Engine {
    pub(crate) fn new(
        stream: UnixStream,
        jobs: UnixStream,
        authority: Arc<Authority>,
        options: ClientOptions,
        notices: Arc<Queue>,
        connection: u64,
    ) -> Result<Self> {
        stream
            .set_read_timeout(Some(Duration::from_millis(20)))
            .map_err(|_| Error::Disconnected)?;
        stream
            .set_write_timeout(Some(options.request_timeout))
            .map_err(|_| Error::Disconnected)?;
        jobs.set_nonblocking(true)
            .map_err(|_| Error::Disconnected)?;
        widen_receive_buffer(&stream);
        Ok(Self {
            stream,
            jobs,
            input: Vec::new(),
            scanned: 0,
            authority,
            options,
            notices,
            connection,
            next_id: 0,
            last_wire_seq: None,
            capabilities: BTreeSet::new(),
            methods: BTreeSet::new(),
            generation: 0,
            accepted_generation: 0,
            accepted_watermark: None,
            #[cfg(test)]
            page_deadline: None,
        })
    }
    pub(crate) fn handshake(&mut self) -> Result<Hello> {
        let value = self.request_unchecked(
            "daemon:status",
            json!([]),
            Instant::now() + self.options.request_timeout,
        )?;
        if value["protocolVersion"] != 1
            || value["closing"] != false
            || value["pid"].as_u64() != Some(self.authority.pid as u64)
        {
            return Err(protocol(
                "incompatible, closing or unexpected fixture owner",
            ));
        }
        self.capabilities = strings(&value["capabilities"])?;
        self.methods = strings(&value["methods"])?;
        // The Node daemon lists the desktop's own commands (project:open, daemon:snapshot, computers:*) only to a client
        // that asks with {commands:true}, as Electron's desktop does. Ask once more, keep its methods, drop the large
        // command definitions. The Rust owner doesn't advertise desktop-commands-v1 and is unaffected.
        #[cfg(feature = "installed-owner")]
        if self.capabilities.contains("desktop-commands-v1") {
            let full = self.request_unchecked(
                "daemon:status",
                json!([{"commands": true}]),
                Instant::now() + self.options.request_timeout,
            )?;
            if full["pid"] != value["pid"] || full["closing"] != false {
                return Err(protocol("the owner changed during the handshake"));
            }
            self.methods = strings(&full["methods"])?;
        }
        for required in ["snapshot-pages-v1", "result-pages-v1"] {
            if !self.capabilities.contains(required) {
                return Err(Error::Capability {
                    required: required.into(),
                });
            }
        }
        Ok(Hello {
            wire: 1,
            capabilities: self.capabilities.clone(),
            owner: value,
        })
    }
    pub(crate) fn request(&mut self, method: &str, args: Value, expires: Instant) -> Result<Value> {
        if !self.methods.contains(method) {
            return Err(Error::Capability {
                required: format!("method:{method}"),
            });
        }
        self.request_unchecked(method, args, expires)
    }
    fn request_unchecked(&mut self, method: &str, args: Value, expires: Instant) -> Result<Value> {
        let mut response = self.exchange(method, args, expires)?;
        if let Some(manifest) = response.get("pages") {
            let (id, count) = self.manifest(manifest, "pageId")?;
            let mut parts = String::new();
            for index in 0..count {
                let page = self.page_exchange("daemon:result-page", json!([id, index]), expires)?;
                self.append(&mut parts, &page["result"])?;
            }
            serde_json::from_str(&parts).map_err(|_| protocol("paged result is not JSON"))
        } else {
            response
                .get_mut("result")
                .map(Value::take)
                .ok_or_else(|| protocol("response has neither result nor pages"))
        }
    }
    fn page_exchange(&mut self, method: &str, args: Value, expires: Instant) -> Result<Value> {
        #[cfg(test)]
        let expires = self.page_deadline.take().unwrap_or(expires);
        // The original operation was submitted before it returned this manifest.
        // A later page fetch failing before its own write cannot undo that fact.
        self.exchange(method, args, expires)
            .map_err(|error| match error {
                Error::TimedOut { .. } => Error::TimedOut { submitted: true },
                error => error,
            })
    }
    fn exchange(&mut self, method: &str, args: Value, expires: Instant) -> Result<Value> {
        self.next_id = self
            .next_id
            .checked_add(1)
            .filter(|id| *id <= JS_MAX)
            .ok_or_else(|| protocol("request ids exhausted"))?;
        let id = self.next_id;
        let mut frame =
            serde_json::to_vec(&json!({"v":1,"id":id,"method":method,"args":args,"pages":true}))
                .map_err(|_| protocol("request encoding failed"))?;
        if frame.len() > self.options.max_frame_bytes {
            return Err(Error::StateTooLarge { hydration: None });
        }
        frame.push(b'\n');
        if Instant::now() >= expires {
            return Err(Error::TimedOut { submitted: false });
        }
        self.stream
            .set_write_timeout(Some(
                expires
                    .saturating_duration_since(Instant::now())
                    .max(Duration::from_nanos(1)),
            ))
            .map_err(|_| Error::Disconnected)?;
        self.stream
            .write_all(&frame)
            .map_err(|_| Error::Disconnected)?;
        loop {
            if Instant::now() >= expires {
                return Err(Error::TimedOut { submitted: true });
            }
            let Some(mut frame) = self.buffered()? else {
                if self.wait(Some(expires))?.socket {
                    self.fill()?;
                }
                continue;
            };
            if self.event(&mut frame)? {
                continue;
            }
            let received = safe_integer(&frame["id"], "response id")?;
            if received < id {
                continue;
            } // Late reply to a timed-out local wait. Never replay it.
            if received != id {
                return Err(protocol("unsolicited response id"));
            }
            if let Some(error) = frame.get("error").filter(|value| !value.is_null()) {
                return Err(remote(error)?);
            }
            return Ok(frame);
        }
    }
    pub(crate) fn idle(&mut self) -> Result<()> {
        let Some(mut frame) = self.buffered()? else {
            let ready = self.wait(None)?;
            if ready.job {
                self.take_wakes()?;
            } else if ready.socket {
                self.fill()?;
            }
            return Ok(());
        };
        if !self.event(&mut frame)? {
            let id = safe_integer(&frame["id"], "response id")?;
            if id > self.next_id {
                return Err(protocol("unsolicited response id"));
            }
        }
        Ok(())
    }
    fn buffered(&mut self) -> Result<Option<Value>> {
        loop {
            let Some(end) = newline(&self.input[self.scanned..]).map(|at| self.scanned + at) else {
                self.scanned = self.input.len();
                if self.input.len() > self.options.max_frame_bytes {
                    return Err(Error::StateTooLarge { hydration: None });
                }
                return Ok(None);
            };
            if end > self.options.max_frame_bytes {
                return Err(Error::StateTooLarge { hydration: None });
            }
            let line = &self.input[..end];
            let frame = if line.starts_with(EVENT_PREFIX) && self.notices.discarding() {
                None
            } else {
                Some(serde_json::from_slice::<Value>(line))
            };
            self.input.drain(..=end);
            self.scanned = 0;
            if self.input.is_empty() && self.input.capacity() > KEPT_INPUT {
                self.input = Vec::new();
            }
            let Some(frame) = frame else { continue };
            let frame = frame.map_err(|_| protocol("invalid JSON frame"))?;
            if frame["v"] != 1 {
                return Err(protocol("incompatible wire version"));
            }
            return Ok(Some(frame));
        }
    }
    fn fill(&mut self) -> Result<()> {
        let mut chunk = [0u8; READ_BYTES];
        // Read at most one byte beyond the limit to distinguish an exact boundary from overflow.
        let allowed = chunk
            .len()
            .min(self.options.max_frame_bytes + 1 - self.input.len());
        match self.stream.read(&mut chunk[..allowed]) {
            Ok(0) => Err(Error::Disconnected),
            Ok(count) => {
                self.input.extend_from_slice(&chunk[..count]);
                Ok(())
            }
            Err(error) if retried(&error) => Ok(()),
            Err(_) => Err(Error::Disconnected),
        }
    }
    fn wait(&self, until: Option<Instant>) -> Result<Ready> {
        let mut fds = [self.stream.as_raw_fd(), self.jobs.as_raw_fd()].map(|fd| libc::pollfd {
            fd,
            events: libc::POLLIN,
            revents: 0,
        });
        let (count, timeout) = match until {
            None => (2, -1),
            Some(until) => {
                let left = until.saturating_duration_since(Instant::now()).as_millis() + 1;
                (1, left.min(i32::MAX as u128) as i32)
            }
        };
        if unsafe { libc::poll(fds.as_mut_ptr(), count, timeout) } < 0 {
            return if std::io::Error::last_os_error().kind() == std::io::ErrorKind::Interrupted {
                Ok(Ready::default())
            } else {
                Err(Error::Disconnected)
            };
        }
        Ok(Ready {
            socket: fds[0].revents != 0,
            job: fds[1].revents != 0,
        })
    }
    fn take_wakes(&mut self) -> Result<()> {
        let mut wakes = [0u8; 64];
        match self.jobs.read(&mut wakes) {
            Ok(0) => Err(Error::Disconnected),
            Ok(_) => Ok(()),
            Err(error) if retried(&error) => Ok(()),
            Err(_) => Err(Error::Disconnected),
        }
    }
    fn event(&mut self, frame: &mut Value) -> Result<bool> {
        let mixed = frame.get("id").is_some();
        let Some(event) = frame.get_mut("event") else {
            return Ok(false);
        };
        if mixed {
            return Err(protocol("mixed response and event frame"));
        }
        let wire_seq = safe_integer(&event["seq"], "event sequence")?;
        if self.last_wire_seq.is_some_and(|last| wire_seq <= last) {
            return Err(protocol("event sequence regressed or repeated"));
        }
        self.last_wire_seq = Some(wire_seq);
        let channel = event["channel"]
            .as_str()
            .filter(|value| !value.is_empty())
            .ok_or_else(|| protocol("event channel missing"))?
            .to_owned();
        let bytes = json_len(event);
        let payload = event
            .get_mut("payload")
            .map(Value::take)
            .ok_or_else(|| protocol("event payload missing"))?;
        if self
            .accepted_watermark
            .is_some_and(|watermark| wire_seq <= watermark)
        {
            return Ok(true);
        }
        let scope = event_scope(&channel, &payload);
        self.notices.push(
            Notice::Event {
                wire_seq,
                scope,
                channel,
                payload,
            },
            bytes,
        )?;
        Ok(true)
    }
    /// One bounded read per worker iteration; all failures are terminal for events.
    pub(crate) fn hydrate(&mut self) -> Result<bool> {
        let Some(batch) = self.notices.hydration() else {
            return Ok(false);
        };
        if batch.scope.as_deref() != Some(&self.authority.project) {
            return Err(Error::StateTooLarge {
                hydration: batch.scope.map(|scope| Hydration {
                    scope,
                    method: "project:read".into(),
                }),
            });
        }
        let mut body = self.request(
            "project:read",
            json!([self.authority.project, {"state":true}]),
            batch.expires,
        )?;
        if body["path"].as_str() != Some(&self.authority.project) || !body["state"].is_object() {
            return Err(protocol("invalid Project hydration result"));
        }
        let state = body.as_object_mut().unwrap().remove("state").unwrap();
        self.notices.hydrated(batch, state)?;
        Ok(true)
    }
    pub(crate) fn snapshot(&mut self, expires: Instant) -> Result<RuntimeSnapshot> {
        self.notices.hold();
        self.generation = self
            .generation
            .checked_add(1)
            .ok_or_else(|| protocol("snapshot generation exhausted"))?;
        if !self.methods.contains("daemon:snapshot") {
            return Err(Error::Capability {
                required: "method:daemon:snapshot".into(),
            });
        }
        let frame = self.exchange("daemon:snapshot", json!([{"paged":true}]), expires)?;
        let manifest = frame
            .get("result")
            .ok_or_else(|| protocol("snapshot manifest missing"))?;
        let watermark = safe_integer(&manifest["eventSeq"], "snapshot watermark")?;
        let (id, count) = self.manifest(manifest, "snapshotId")?;
        let mut parts = String::new();
        for index in 0..count {
            let page = self.page_exchange("daemon:snapshot-page", json!([id, index]), expires)?;
            self.append(&mut parts, &page["result"])?;
        }
        let body: Value =
            serde_json::from_str(&parts).map_err(|_| protocol("snapshot is not JSON"))?;
        if !body.is_object() || body["eventSeq"].as_u64() != Some(watermark) {
            return Err(protocol("snapshot watermark disagrees with manifest"));
        }
        if self
            .accepted_watermark
            .is_some_and(|accepted| watermark < accepted)
        {
            return Err(protocol("snapshot watermark regressed"));
        }
        Ok(RuntimeSnapshot {
            body,
            event_seq: watermark,
            receipt: SnapshotReceipt {
                connection: self.connection,
                generation: self.generation,
                watermark,
            },
        })
    }
    pub(crate) fn accept(&mut self, receipt: SnapshotReceipt) -> Result<()> {
        if receipt.connection != self.connection
            || receipt.generation != self.generation
            || receipt.generation < self.accepted_generation
            || self
                .accepted_watermark
                .is_some_and(|watermark| receipt.watermark < watermark)
        {
            return Err(Error::StaleSnapshot);
        }
        if receipt.generation == self.accepted_generation {
            return if self.accepted_watermark == Some(receipt.watermark) {
                Ok(())
            } else {
                Err(Error::StaleSnapshot)
            };
        }
        self.accepted_generation = receipt.generation;
        self.accepted_watermark = Some(receipt.watermark);
        self.notices.release(receipt.watermark);
        Ok(())
    }
    fn manifest(&self, manifest: &Value, id_field: &str) -> Result<(Value, usize)> {
        let count = manifest["pageCount"]
            .as_u64()
            .filter(|count| *count > 0 && *count <= self.options.max_pages as u64)
            .ok_or_else(|| protocol("invalid page count"))?;
        let id = &manifest[id_field];
        if !(id
            .as_str()
            .is_some_and(|id| !id.is_empty() && id.len() <= 1024)
            || id.as_u64().is_some_and(|id| id > 0 && id <= JS_MAX))
        {
            return Err(protocol("invalid page identity"));
        }
        Ok((id.clone(), count as usize))
    }
    fn append(&self, parts: &mut String, page: &Value) -> Result<()> {
        let text = page
            .as_str()
            .ok_or_else(|| protocol("page is not a string"))?;
        if text.len() > self.options.max_paged_bytes.saturating_sub(parts.len()) {
            return Err(Error::StateTooLarge { hydration: None });
        }
        parts.push_str(text);
        Ok(())
    }
}
#[derive(Default)]
struct Ready {
    socket: bool,
    job: bool,
}
fn retried(error: &std::io::Error) -> bool {
    matches!(
        error.kind(),
        std::io::ErrorKind::WouldBlock
            | std::io::ErrorKind::TimedOut
            | std::io::ErrorKind::Interrupted
    )
}
fn newline(bytes: &[u8]) -> Option<usize> {
    let start = bytes.as_ptr();
    let found = unsafe { libc::memchr(start.cast(), i32::from(b'\n'), bytes.len()) };
    (!found.is_null()).then(|| found as usize - start as usize)
}
fn widen_receive_buffer(stream: &UnixStream) {
    unsafe {
        libc::setsockopt(
            stream.as_raw_fd(),
            libc::SOL_SOCKET,
            libc::SO_RCVBUF,
            std::ptr::from_ref(&RECEIVE_BUFFER).cast(),
            size_of::<libc::c_int>() as libc::socklen_t,
        );
    }
}
pub(crate) fn json_len(value: &Value) -> usize {
    struct Count(usize);
    impl Write for Count {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            self.0 += bytes.len();
            Ok(bytes.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    let mut count = Count(0);
    let _ = serde_json::to_writer(&mut count, value);
    count.0
}
fn strings(value: &Value) -> Result<BTreeSet<String>> {
    let array = value
        .as_array()
        .ok_or_else(|| protocol("expected a string list"))?;
    array
        .iter()
        .map(|value| {
            value
                .as_str()
                .map(str::to_owned)
                .ok_or_else(|| protocol("expected a string list"))
        })
        .collect()
}
pub(crate) fn safe_integer(value: &Value, field: &str) -> Result<u64> {
    value
        .as_u64()
        .filter(|value| *value <= JS_MAX)
        .ok_or_else(|| protocol(format!("invalid {field}")))
}
fn remote(value: &Value) -> Result<Error> {
    Ok(Error::Remote {
        code: value["code"]
            .as_str()
            .ok_or_else(|| protocol("remote error code missing"))?
            .into(),
        message: value["message"]
            .as_str()
            .ok_or_else(|| protocol("remote error message missing"))?
            .into(),
        payload: value.clone(),
    })
}
fn event_scope(channel: &str, payload: &Value) -> Option<String> {
    if channel == "project:state" {
        return payload["path"].as_str().map(str::to_owned);
    }
    if channel == "link:state" {
        return payload["linkId"]
            .as_str()
            .map(|id| format!("milagre-link:{id}"));
    }
    payload["chatId"]
        .as_str()
        .map(|id| {
            id.rsplit_once('#')
                .map_or(id, |(scope, _)| scope)
                .to_owned()
        })
        .or_else(|| payload["projectPath"].as_str().map(str::to_owned))
}
