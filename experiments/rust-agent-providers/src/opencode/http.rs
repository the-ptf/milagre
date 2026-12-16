//! A minimal HTTP/1.1 client for OpenCode's loopback server: one request per connection, bodies by
//! `Content-Length`, chunked or to the end, and a reader for its `text/event-stream`.
use std::time::Duration;
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::TcpStream,
};

/// Where the server listens: `http://host:port`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Origin {
    pub host: String,
    pub port: u16,
}

impl Origin {
    /// Only plain-HTTP loopback origins: Milagre never sends the server's password anywhere else.
    pub fn parse(url: &str) -> Option<Origin> {
        let rest = url.strip_prefix("http://")?;
        let authority = rest.split(['/', '?', '#']).next()?;
        let (host, port) = authority.rsplit_once(':')?;
        let host = host.trim_start_matches('[').trim_end_matches(']');
        let loopback = host == "localhost"
            || host
                .parse::<std::net::IpAddr>()
                .is_ok_and(|address| address.is_loopback());
        if !loopback {
            return None;
        }
        Some(Origin {
            host: host.to_owned(),
            port: port.parse().ok()?,
        })
    }

    fn address(&self) -> String {
        if self.host.contains(':') {
            format!("[{}]:{}", self.host, self.port)
        } else {
            format!("{}:{}", self.host, self.port)
        }
    }

    fn host_header(&self) -> String {
        self.address()
    }
}

/// `application/x-www-form-urlencoded`, as `URLSearchParams` writes it.
pub fn form_encode(text: &str) -> String {
    let mut out = String::new();
    for byte in text.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'*' | b'-' | b'.' | b'_' => {
                out.push(byte as char)
            }
            b' ' => out.push('+'),
            other => out.push_str(&format!("%{other:02X}")),
        }
    }
    out
}

/// A finished response.
#[derive(Debug)]
pub struct Response {
    pub status: u16,
    pub body: Vec<u8>,
}

impl Response {
    pub fn ok(&self) -> bool {
        (200..300).contains(&self.status)
    }
}

#[derive(Debug)]
pub enum Failure {
    /// No answer within the time given.
    Timeout,
    /// The connection failed or the answer wasn't HTTP.
    Network(String),
}

struct Head {
    status: u16,
    length: Option<usize>,
    chunked: bool,
}

async fn read_head(reader: &mut BufReader<TcpStream>) -> Result<Head, Failure> {
    let mut line = String::new();
    let network = |error: std::io::Error| Failure::Network(error.to_string());
    reader.read_line(&mut line).await.map_err(network)?;
    let status = line
        .split_whitespace()
        .nth(1)
        .and_then(|code| code.parse().ok())
        .ok_or_else(|| Failure::Network("not an HTTP response".into()))?;
    let mut head = Head {
        status,
        length: None,
        chunked: false,
    };
    loop {
        line.clear();
        if reader.read_line(&mut line).await.map_err(network)? == 0 {
            return Err(Failure::Network("the response ended early".into()));
        }
        let header = line.trim_end();
        if header.is_empty() {
            return Ok(head);
        }
        if let Some((name, value)) = header.split_once(':') {
            let value = value.trim();
            match name.trim().to_ascii_lowercase().as_str() {
                "content-length" => head.length = value.parse().ok(),
                "transfer-encoding" => {
                    head.chunked = value.to_ascii_lowercase().contains("chunked")
                }
                _ => {}
            }
        }
    }
}

/// Reads a body as it arrives: by length, in chunks, or to the end of the connection.
pub struct Body {
    reader: BufReader<TcpStream>,
    length: Option<usize>,
    chunked: bool,
    left: usize,
    done: bool,
}

impl Body {
    /// The next piece, `None` at the end.
    pub async fn next(&mut self) -> std::io::Result<Option<Vec<u8>>> {
        if self.done {
            return Ok(None);
        }
        if self.chunked {
            if self.left == 0 {
                let mut line = String::new();
                if self.reader.read_line(&mut line).await? == 0 {
                    self.done = true;
                    return Ok(None);
                }
                if line.trim().is_empty() {
                    line.clear();
                    if self.reader.read_line(&mut line).await? == 0 {
                        self.done = true;
                        return Ok(None);
                    }
                }
                let size = usize::from_str_radix(line.trim().split(';').next().unwrap_or(""), 16)
                    .map_err(|_| {
                    std::io::Error::new(std::io::ErrorKind::InvalidData, "bad chunk size")
                })?;
                if size == 0 {
                    self.done = true;
                    return Ok(None);
                }
                self.left = size;
            }
            let mut buffer = vec![0u8; self.left.min(16 * 1024)];
            let read = self.reader.read(&mut buffer).await?;
            if read == 0 {
                self.done = true;
                return Ok(None);
            }
            self.left -= read;
            buffer.truncate(read);
            return Ok(Some(buffer));
        }
        let want = match self.length {
            Some(_) if self.left == 0 => {
                self.done = true;
                return Ok(None);
            }
            Some(_) => self.left.min(16 * 1024),
            None => 16 * 1024,
        };
        let mut buffer = vec![0u8; want];
        let read = self.reader.read(&mut buffer).await?;
        if read == 0 {
            self.done = true;
            return Ok(None);
        }
        if self.length.is_some() {
            self.left -= read;
        }
        buffer.truncate(read);
        Ok(Some(buffer))
    }
}

async fn open(
    origin: &Origin,
    method: &str,
    target: &str,
    headers: &[(&str, &str)],
    body: Option<&[u8]>,
) -> Result<(u16, Body), Failure> {
    let stream = TcpStream::connect(origin.address())
        .await
        .map_err(|error| Failure::Network(error.to_string()))?;
    let _ = stream.set_nodelay(true);
    let mut request = format!(
        "{method} {target} HTTP/1.1\r\nhost: {}\r\nconnection: close\r\n",
        origin.host_header()
    );
    for (name, value) in headers {
        request.push_str(&format!("{name}: {value}\r\n"));
    }
    if let Some(body) = body {
        request.push_str(&format!("content-length: {}\r\n", body.len()));
    } else if !matches!(method, "GET" | "HEAD") {
        request.push_str("content-length: 0\r\n");
    }
    request.push_str("\r\n");
    let mut bytes = request.into_bytes();
    if let Some(body) = body {
        bytes.extend_from_slice(body);
    }
    let mut reader = BufReader::new(stream);
    reader
        .get_mut()
        .write_all(&bytes)
        .await
        .map_err(|error| Failure::Network(error.to_string()))?;
    let head = read_head(&mut reader).await?;
    let no_body = method == "HEAD" || head.status == 204 || head.status == 304;
    Ok((
        head.status,
        Body {
            reader,
            length: if no_body { Some(0) } else { head.length },
            chunked: head.chunked && !no_body,
            left: if no_body { 0 } else { head.length.unwrap_or(0) },
            done: false,
        },
    ))
}

/// One request; the whole answer within `timeout` when given.
pub async fn request(
    origin: &Origin,
    method: &str,
    target: &str,
    headers: &[(&str, &str)],
    body: Option<&[u8]>,
    timeout: Option<Duration>,
) -> Result<Response, Failure> {
    let exchange = async {
        let (status, mut body) = open(origin, method, target, headers, body).await?;
        let mut bytes = Vec::new();
        while let Some(piece) = body
            .next()
            .await
            .map_err(|error| Failure::Network(error.to_string()))?
        {
            bytes.extend(piece);
        }
        Ok(Response {
            status,
            body: bytes,
        })
    };
    match timeout {
        Some(limit) => tokio::time::timeout(limit, exchange)
            .await
            .unwrap_or(Err(Failure::Timeout)),
        None => exchange.await,
    }
}

/// A streamed GET: the status and the body to read as it comes.
pub async fn stream(
    origin: &Origin,
    target: &str,
    headers: &[(&str, &str)],
) -> Result<(u16, Body), Failure> {
    open(origin, "GET", target, headers, None).await
}

/// Splits an event stream into the `data:` payloads of its frames, as `readEvents` does.
#[derive(Default)]
pub struct Frames {
    buffer: String,
    pending: Vec<u8>,
}

impl Frames {
    pub fn push(&mut self, bytes: &[u8]) -> Vec<String> {
        self.pending.extend_from_slice(bytes);
        let valid = match std::str::from_utf8(&self.pending) {
            Ok(text) => text.len(),
            Err(error) if error.error_len().is_none() => error.valid_up_to(),
            Err(_) => self.pending.len(),
        };
        let chunk: Vec<u8> = self.pending.drain(..valid).collect();
        self.buffer.push_str(&String::from_utf8_lossy(&chunk));
        let mut frames = Vec::new();
        while let Some(end) = self.buffer.find("\n\n") {
            let frame: String = self.buffer.drain(..end + 2).collect();
            let data = frame[..end]
                .split('\n')
                .filter_map(|line| line.strip_prefix("data:"))
                .map(str::trim_start)
                .collect::<Vec<_>>()
                .join("\n");
            if !data.is_empty() {
                frames.push(data);
            }
        }
        frames
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn origins_frames_and_queries() {
        assert_eq!(
            Origin::parse("http://127.0.0.1:4096"),
            Some(Origin {
                host: "127.0.0.1".into(),
                port: 4096
            })
        );
        assert_eq!(Origin::parse("http://example.com:80"), None);
        assert_eq!(Origin::parse("https://127.0.0.1:80"), None);
        assert_eq!(
            form_encode("location[directory]"),
            "location%5Bdirectory%5D"
        );
        assert_eq!(form_encode("a b/é"), "a+b%2F%C3%A9");
        let mut frames = Frames::default();
        assert!(frames.push(b"data: {\"a\":").is_empty());
        assert_eq!(frames.push(b"1}\n\n: ping\n\ndata: x\n"), vec!["{\"a\":1}"]);
        assert_eq!(frames.push(b"\n"), vec!["x"]);
    }
}
