//! A phone the Node daemon paired connects to the Rust owner on the local network, with no new pairing: the Node
//! oracle (`../rust-remote/tests/node-profile-node.cjs`) turns phone access on and pairs a phone in a throwaway
//! isolated copy, the owner serves that data directory with `--phone-lan`, and a phone dials it over a real socket.
use milagre_owner_store::Isolation;
use milagre_profile_owner::{policy::owner_policy, start, Options};
use milagre_remote::{
    channel::{phone_hello, Channel, HelloOptions},
    PublicKey, SecretKey,
};
use rand_core::OsRng;
use serde_json::{json, Value};
use std::{
    io::{Read, Write},
    net::{SocketAddr, TcpStream},
    path::{Path, PathBuf},
    process::Command,
    time::Duration,
};
use tungstenite::{client::IntoClientRequest, Message, WebSocket};

const PHONE: [u8; 32] = [1; 32];
const PAIRED_AT: u64 = 1_700_000_000_000;
const NAME: &str = "Oracle phone";

fn node(command: &str, dir: &Path, args: &[&str]) -> Value {
    let script =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../rust-remote/tests/node-profile-node.cjs");
    let output = Command::new("node")
        .arg(script)
        .arg(command)
        .arg(dir)
        .args(args)
        .env_remove("ELECTRON_RUN_AS_NODE")
        .env_remove("MILAGRE_DATA_DIR")
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "node {command}: {}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    serde_json::from_slice(&output.stdout).unwrap()
}

struct Copy {
    _temp: tempfile::TempDir,
    root: PathBuf,
    data_dir: PathBuf,
}

fn isolated_copy() -> Copy {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    Isolation::create(&root, &owner_policy()).unwrap();
    let data_dir = root.join("profile");
    std::fs::create_dir_all(&data_dir).unwrap();
    Copy {
        _temp: temp,
        root,
        data_dir,
    }
}

fn options(copy: &Copy) -> Options {
    Options {
        data_dir: copy.data_dir.clone(),
        app_version: "phone-lan".into(),
        chats_home: Some(copy.root.join("chats")),
        worktree_root: Some(copy.root.join("worktrees")),
        cwd: None,
    }
}

fn http(address: SocketAddr, request: &str) -> String {
    let mut stream = TcpStream::connect(address).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(10)))
        .unwrap();
    stream.write_all(request.as_bytes()).unwrap();
    let mut response = String::new();
    stream.read_to_string(&mut response).unwrap();
    response
}

fn status_line(response: &str) -> &str {
    response.lines().next().unwrap_or_default()
}

fn body(response: &str) -> Value {
    serde_json::from_str(response.split("\r\n\r\n").nth(1).unwrap()).unwrap()
}

type Socket = WebSocket<TcpStream>;

fn dial(address: SocketAddr, host_id: &str) -> Socket {
    let stream = TcpStream::connect(address).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(10)))
        .unwrap();
    let request = format!("ws://{address}/v1/phone?id={host_id}")
        .into_client_request()
        .unwrap();
    let (socket, _) = tungstenite::client(request, stream).unwrap();
    socket
}

fn binary(socket: &mut Socket) -> Option<Vec<u8>> {
    loop {
        match socket.read() {
            Ok(Message::Binary(bytes)) => return Some(bytes.to_vec()),
            Ok(Message::Close(_)) | Err(_) => return None,
            Ok(_) => continue,
        }
    }
}

enum Outcome {
    Open(Channel),
    Refused(Value),
    Closed,
}

fn connect(socket: &mut Socket, phone: &SecretKey, host: &PublicKey, token: &str) -> Outcome {
    let (hello, pending) = phone_hello(
        phone,
        host,
        token,
        HelloOptions {
            name: Some(NAME),
            ..HelloOptions::default()
        },
        &mut OsRng,
    )
    .unwrap();
    socket.send(Message::Binary(hello.into())).unwrap();
    match binary(socket) {
        Some(reply) if reply.first() == Some(&2) => Outcome::Open(pending.finish(&reply).unwrap()),
        Some(reply) if reply.first() == Some(&4) => {
            Outcome::Refused(serde_json::from_slice(&reply[1..]).unwrap())
        }
        _ => Outcome::Closed,
    }
}

fn exchange(socket: &mut Socket, channel: &mut Channel, message: Value) -> Value {
    let sealed = channel
        .seal_encoded(message.to_string().as_bytes())
        .unwrap();
    socket.send(Message::Binary(sealed.into())).unwrap();
    let reply = binary(socket).expect("a sealed reply");
    serde_json::from_slice(&channel.open_encoded(&reply).unwrap()).unwrap()
}

fn device(data_dir: &Path, key: &str) -> Value {
    let devices: Value =
        serde_json::from_slice(&std::fs::read(data_dir.join("devices.json")).unwrap()).unwrap();
    devices["devices"]
        .as_array()
        .unwrap()
        .iter()
        .find(|device| device["key"] == key)
        .cloned()
        .unwrap_or(Value::Null)
}

#[test]
fn a_phone_node_paired_connects_over_the_local_network() {
    let copy = isolated_copy();
    let phone = SecretKey::from(PHONE);
    let phone_key = milagre_remote::node_profile::b64url(phone.public_key().as_bytes());
    let paired = node(
        "pair",
        &copy.data_dir,
        &[&hex::encode(PHONE), &PAIRED_AT.to_string(), NAME],
    );
    assert_eq!(paired["accepted"], true, "{paired}");
    let host_id = paired["hostId"].as_str().unwrap().to_owned();
    let token = paired["token"].as_str().unwrap().to_owned();
    let host_box: [u8; 32] =
        milagre_remote::node_profile::from_b64url(paired["boxPublic"].as_str().unwrap())
            .unwrap()
            .try_into()
            .unwrap();
    let host = PublicKey::from(host_box);
    let identity_before = std::fs::read(copy.data_dir.join("relay-identity.json")).unwrap();
    assert_eq!(device(&copy.data_dir, &phone_key)["lastSeen"], PAIRED_AT);

    let owner = start(&options(&copy)).unwrap();
    let (address, served_id) = owner
        .start_phone_lan("127.0.0.1:0".parse().unwrap())
        .unwrap();
    assert_eq!(served_id, host_id);

    let hello = http(address, "GET /v1/hello HTTP/1.1\r\nhost: lan\r\n\r\n");
    assert_eq!(status_line(&hello), "HTTP/1.1 200 OK", "{hello}");
    assert_eq!(body(&hello), json!({ "v": 1, "hostId": host_id }));
    assert!(hello
        .to_ascii_lowercase()
        .contains("cache-control: no-store"));
    let other = http(address, "GET /v1/other HTTP/1.1\r\nhost: lan\r\n\r\n");
    assert_eq!(status_line(&other), "HTTP/1.1 404 Not Found");
    let wrong_host = http(
        address,
        "GET /v1/phone?id=someone-else HTTP/1.1\r\nhost: lan\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-version: 13\r\nsec-websocket-key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n",
    );
    assert_eq!(status_line(&wrong_host), "HTTP/1.1 404 Not Found");

    let mut socket = dial(address, &host_id);
    let Outcome::Open(mut channel) = connect(&mut socket, &phone, &host, &token) else {
        panic!("the phone Node paired was refused");
    };
    assert_eq!(
        exchange(&mut socket, &mut channel, json!({ "t": "ping" })),
        json!({ "t": "pong" })
    );
    let response = exchange(
        &mut socket,
        &mut channel,
        json!({ "t": "req", "id": 1, "method": "GET", "path": "/v1/status", "headers": {}, "chunk": "", "more": false }),
    );
    assert_eq!(response["t"], "res");
    assert_eq!(response["id"], 1);
    assert_eq!(response["status"], 503);
    assert_eq!(response["more"], false);
    let seen = device(&copy.data_dir, &phone_key);
    assert!(seen["lastSeen"].as_u64().unwrap() > PAIRED_AT, "{seen}");
    assert_eq!(seen["pairedAt"], PAIRED_AT);
    assert_eq!(seen["name"], NAME);
    socket.close(None).unwrap();
    let _ = binary(&mut socket);

    let mut stranger = dial(address, &host_id);
    let refused = connect(
        &mut stranger,
        &SecretKey::generate(&mut OsRng),
        &host,
        &token,
    );
    assert!(
        matches!(&refused, Outcome::Refused(error) if *error == json!({ "t": "error", "code": "unknown-phone" })),
        "a stranger is refused while the pairing window is closed"
    );
    let mut wrong_token = dial(address, &host_id);
    let refused = connect(&mut wrong_token, &phone, &host, &"0".repeat(64));
    assert!(
        matches!(&refused, Outcome::Refused(error) if error["code"] == "bad-token"),
        "a wrong token is refused"
    );
    let mut text = dial(address, &host_id);
    text.send(Message::Text("hello".into())).unwrap();
    assert!(
        binary(&mut text).is_none(),
        "a text hello closes the socket"
    );

    owner.server.shutdown().unwrap();
    owner.finish().unwrap();
    assert!(TcpStream::connect_timeout(&address, Duration::from_secs(1)).is_err());
    assert_eq!(
        std::fs::read(copy.data_dir.join("relay-identity.json")).unwrap(),
        identity_before
    );

    let again = node(
        "accept",
        &copy.data_dir,
        &[
            &hex::encode(PHONE),
            paired["boxPublic"].as_str().unwrap(),
            &token,
            &(PAIRED_AT + 1).to_string(),
            NAME,
        ],
    );
    assert_eq!(
        again["accepted"], true,
        "Node still accepts the phone after Rust served it: {again}"
    );
    assert_eq!(again["hostId"], host_id.as_str());
    assert_eq!(again["added"], json!([]));
}

#[test]
fn the_local_network_host_needs_phone_access_on() {
    let copy = isolated_copy();
    let owner = start(&options(&copy)).unwrap();
    let off = owner
        .start_phone_lan("127.0.0.1:0".parse().unwrap())
        .unwrap_err();
    assert!(off.contains("Phone access can't start"), "{off}");
    assert!(!copy.data_dir.join("devices.json").exists());
    assert!(!copy.data_dir.join("relay-identity.json").exists());
    owner.server.shutdown().unwrap();
    owner.finish().unwrap();

    node(
        "pair",
        &copy.data_dir,
        &[&hex::encode(PHONE), &PAIRED_AT.to_string(), NAME],
    );
    let mobile = copy.data_dir.join("mobile.json");
    let mut config: Value = serde_json::from_slice(&std::fs::read(&mobile).unwrap()).unwrap();
    config["lan"] = false.into();
    std::fs::write(&mobile, serde_json::to_string_pretty(&config).unwrap()).unwrap();
    let owner = start(&options(&copy)).unwrap();
    let off = owner
        .start_phone_lan("127.0.0.1:0".parse().unwrap())
        .unwrap_err();
    assert!(off.contains("local network is off"), "{off}");
    owner.server.shutdown().unwrap();
    owner.finish().unwrap();
}
