use std::sync::{Arc, Mutex};

use serde_json::{Value, json};

use crate::data::terminal::OpenTerminal;
use crate::data::{DataFuture, now, ready};
use crate::live::daemon::{TERMINALS, terminal_reads};
use crate::live::terminals::{self, Commands};

const ID: &str = "0b7c9222-5350-4caa-8a7d-bac719012b1c";

#[derive(Default)]
struct Fake {
    sent: Mutex<Vec<(String, String, String, Value)>>,
    closed: Mutex<Vec<String>>,
    answers: Mutex<Vec<(String, Value)>>,
}

impl Fake {
    fn answer(&self, method: &str, value: Value) {
        self.answers.lock().unwrap().push((method.into(), value));
    }

    fn sent(&self) -> Vec<(String, String, String, Value)> {
        self.sent.lock().unwrap().clone()
    }
}

impl Commands for Fake {
    fn request(&self, lane: &str, computer: &str, method: &str, args: Value) -> DataFuture<Value> {
        self.sent.lock().unwrap().push((lane.into(), computer.into(), method.into(), args));
        let answer = self.answers.lock().unwrap().iter().find(|(m, _)| m == method).map(|(_, v)| v.clone());
        ready(answer.ok_or_else(|| anyhow::anyhow!("no answer for {method}")))
    }

    fn close_lane(&self, lane: &str) {
        self.closed.lock().unwrap().push(lane.into());
    }
}

fn info(chat: &str) -> Value {
    json!({ "id": ID, "chatId": chat, "title": "zsh", "cwd": "/work/app", "label": "app", "busy": false, "cols": 100, "rows": 30, "createdAt": 5 })
}

#[test]
fn a_local_chat_opens_lists_and_types_with_mains_request_objects() {
    let fake = Fake::default();
    fake.answer("terminal:open", info("/work/app#7"));
    fake.answer("terminal:list", json!({ "terminals": [info("/work/app#7")] }));
    fake.answer("terminal:input", json!({ "accepted": true }));
    fake.answer("terminal:resize", Value::Null);
    let request = OpenTerminal { chat: "/work/app#7".into(), cwd: None, cols: 100, rows: 30, command: Some("npm test".into()) };
    let opened = now(terminals::open(&fake, request)).unwrap();
    assert_eq!((&*opened.id, &*opened.chat, &*opened.label, opened.cols), (ID, "/work/app#7", "app", 100));
    let listed = now(terminals::list(&fake, "/work/app#7")).unwrap();
    assert_eq!(listed, vec![opened]);
    assert!(now(terminals::input(&fake, "/work/app#7", ID, "ls\r".into())).unwrap());
    now(terminals::resize(&fake, "/work/app#7", ID, 120, 40)).unwrap();
    let sent = fake.sent();
    assert!(sent.iter().all(|(lane, computer, _, _)| lane == TERMINALS && computer == "local"), "{sent:?}");
    assert_eq!(sent[0].3, json!([{ "chatId": "/work/app#7", "cols": 100, "rows": 30, "command": "npm test" }]));
    assert_eq!(sent[1].3, json!([{ "chatId": "/work/app#7" }]));
    assert_eq!(sent[2].3, json!([{ "terminalId": ID, "data": "ls\r" }]));
    assert_eq!(sent[3].3, json!([{ "terminalId": ID, "cols": 120, "rows": 40 }]));
}

#[test]
fn a_paired_computers_chat_goes_through_it_and_comes_back_under_this_windows_key() {
    let fake = Fake::default();
    fake.answer("terminal:list", json!({ "terminals": [info("/srv/api#3")] }));
    let listed = now(terminals::list(&fake, "harbor|/srv/api#3")).unwrap();
    assert_eq!(&*listed[0].chat, "harbor|/srv/api#3");
    let (lane, computer, method, args) = fake.sent().remove(0);
    assert_eq!((lane.as_str(), computer.as_str(), method.as_str()), (TERMINALS, "harbor", "terminal:list"));
    assert_eq!(args, json!([{ "chatId": "/srv/api#3" }]), "the key as that computer names it");
}

#[test]
fn each_terminal_reads_on_its_own_connection_until_it_ends() {
    let fake = Arc::new(Fake::default());
    fake.answer("terminal:read", json!({ "offset": 12, "data": "hello\r\n", "reset": false, "ended": false }));
    let read = now(terminals::read(fake.clone(), "/work/app#7", ID, 0, Some(65536))).unwrap();
    assert_eq!((read.offset, read.data.as_str(), read.ended), (12, "hello\r\n", false));
    let (lane, _, _, args) = fake.sent().remove(0);
    assert_eq!(lane, terminal_reads(ID));
    assert_eq!(args, json!([{ "terminalId": ID, "after": 0, "limit": 65536 }]));
    assert!(fake.closed.lock().unwrap().is_empty());

    let fake = Arc::new(Fake::default());
    fake.answer("terminal:read", json!({ "offset": 12, "data": "", "reset": false, "ended": true, "terminal": info("/work/app#7") }));
    let read = now(terminals::read(fake.clone(), "/work/app#7", ID, 12, None)).unwrap();
    assert!(read.ended && read.terminal.is_some());
    assert_eq!(*fake.closed.lock().unwrap(), vec![terminal_reads(ID)], "an ended shell frees its connection");
}

#[test]
fn closing_frees_the_read_connection_and_shells_decode() {
    let fake = Arc::new(Fake::default());
    fake.answer("terminal:close", Value::Null);
    fake.answer(
        "terminal:setShell",
        json!({ "shells": [{ "file": "/bin/zsh", "label": "zsh" }, { "file": "/bin/bash", "label": "bash" }], "defaultShell": "/bin/zsh", "selectedShell": "/bin/bash" }),
    );
    now(terminals::close(fake.clone(), "/work/app#7", ID)).unwrap();
    assert_eq!(*fake.closed.lock().unwrap(), vec![terminal_reads(ID)]);
    let profiles = now(terminals::set_shell(fake.as_ref(), "/work/app#7", Some("/bin/bash".into()))).unwrap();
    assert_eq!(profiles.shells.len(), 2);
    assert_eq!((&*profiles.default_shell, profiles.selected_shell.as_deref()), ("/bin/zsh", Some("/bin/bash")));
    let sent = fake.sent();
    assert_eq!(sent[0].3, json!([{ "terminalId": ID }]));
    assert_eq!(sent[1].3, json!([{ "shell": "/bin/bash" }]));
}
