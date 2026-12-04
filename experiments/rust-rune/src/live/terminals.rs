//! The live source's Terminals: main's `terminal:*` renderer commands (`TerminalApi` in
//! `packages/shared/src/terminal.ts`, served by `packages/core/src/terminals.cjs`), each with its one request object,
//! on the Chat's computer. A paired computer's Chat goes through `computers:invoke` with the key as that computer names
//! it, and the Terminals it answers come back under this window's key.
//!
//! A connection answers one call at a time and `terminal:read` holds its call for up to eight seconds, so each
//! Terminal reads on a connection of its own ([`daemon::terminal_reads`]), closed when it ends or closes, and every
//! other call shares [`daemon::TERMINALS`], where typing never waits behind a read.

use std::sync::Arc;

use serde_json::{Value, json};

use super::daemon;
use crate::data::terminal::{OpenTerminal, TerminalInfo, TerminalProfiles, TerminalRead, TerminalShell};
use crate::data::{DataFuture, then};
use crate::logic::identity::scopes::{computer_of_key, qualify_key, unqualify_key};

/// What the Terminals ask of the daemon: one renderer command on a named connection.
pub trait Commands: Send + Sync + 'static {
    fn request(&self, lane: &str, computer: &str, method: &str, args: Value) -> DataFuture<Value>;
    fn close_lane(&self, lane: &str);
}

impl Commands for super::Live {
    fn request(&self, lane: &str, computer: &str, method: &str, args: Value) -> DataFuture<Value> {
        super::Live::request(self, lane, computer, method, args)
    }

    fn close_lane(&self, lane: &str) {
        super::Live::close_lane(self, lane);
    }
}

fn call(commands: &dyn Commands, lane: &str, chat: &str, method: &str, request: Value) -> DataFuture<Value> {
    commands.request(lane, computer_of_key(chat), method, json!([request]))
}

/// `terminal:profiles` on the Chat's computer.
pub fn profiles(commands: &dyn Commands, chat: &str) -> DataFuture<TerminalProfiles> {
    then(commands.request(daemon::TERMINALS, computer_of_key(chat), "terminal:profiles", json!([])), |answer| Ok(read_profiles(&answer)))
}

/// `terminal:setShell [{ shell }]`; `None` is Automatic.
pub fn set_shell(commands: &dyn Commands, chat: &str, shell: Option<String>) -> DataFuture<TerminalProfiles> {
    then(call(commands, daemon::TERMINALS, chat, "terminal:setShell", json!({ "shell": shell })), |answer| Ok(read_profiles(&answer)))
}

/// `terminal:list [{ chatId }]` → the Chat's Terminals under this window's key.
pub fn list(commands: &dyn Commands, chat: &str) -> DataFuture<Vec<TerminalInfo>> {
    let computer = computer_of_key(chat).to_owned();
    let request = json!({ "chatId": unqualify_key(chat) });
    then(call(commands, daemon::TERMINALS, chat, "terminal:list", request), move |answer| {
        Ok(answer["terminals"].as_array().into_iter().flatten().filter_map(|info| read_info(info, &computer)).collect())
    })
}

/// `terminal:open [{ chatId, cwd, cols, rows, command }]` → the new Terminal.
pub fn open(commands: &dyn Commands, request: OpenTerminal) -> DataFuture<TerminalInfo> {
    let computer = computer_of_key(&request.chat).to_owned();
    let mut body = json!({ "chatId": unqualify_key(&request.chat), "cols": request.cols, "rows": request.rows });
    if let Some(cwd) = &request.cwd {
        body["cwd"] = json!(cwd.as_ref());
    }
    if let Some(command) = &request.command {
        body["command"] = json!(command);
    }
    then(call(commands, daemon::TERMINALS, &request.chat, "terminal:open", body), move |answer| {
        read_info(&answer, &computer).ok_or_else(|| anyhow::anyhow!("The Terminal opened without its details."))
    })
}

/// `terminal:read [{ terminalId, after, limit }]` on the Terminal's own connection, which closes once the shell ends.
pub fn read(commands: Arc<dyn Commands>, chat: &str, id: &str, after: u64, limit: Option<u64>) -> DataFuture<TerminalRead> {
    let computer = computer_of_key(chat).to_owned();
    let lane = daemon::terminal_reads(id);
    let mut request = json!({ "terminalId": id, "after": after });
    if let Some(limit) = limit {
        request["limit"] = json!(limit);
    }
    let future = call(commands.as_ref(), &lane, chat, "terminal:read", request);
    then(future, move |answer| {
        let read = read_output(&answer, &computer);
        if read.ended {
            commands.close_lane(&lane);
        }
        Ok(read)
    })
}

/// `terminal:input [{ terminalId, data }]` → whether the shell took it.
pub fn input(commands: &dyn Commands, chat: &str, id: &str, data: String) -> DataFuture<bool> {
    then(call(commands, daemon::TERMINALS, chat, "terminal:input", json!({ "terminalId": id, "data": data })), |answer| {
        Ok(answer["accepted"] != false)
    })
}

/// `terminal:resize [{ terminalId, cols, rows }]`.
pub fn resize(commands: &dyn Commands, chat: &str, id: &str, cols: u16, rows: u16) -> DataFuture<()> {
    then(call(commands, daemon::TERMINALS, chat, "terminal:resize", json!({ "terminalId": id, "cols": cols, "rows": rows })), |_| Ok(()))
}

/// `terminal:close [{ terminalId }]`, and the Terminal's read connection with it.
pub fn close(commands: Arc<dyn Commands>, chat: &str, id: &str) -> DataFuture<()> {
    let lane = daemon::terminal_reads(id);
    then(call(commands.as_ref(), daemon::TERMINALS, chat, "terminal:close", json!({ "terminalId": id })), move |_| {
        commands.close_lane(&lane);
        Ok(())
    })
}

fn text(value: &Value, key: &str) -> Arc<str> {
    value[key].as_str().unwrap_or_default().into()
}

fn cells(value: &Value, key: &str, fallback: u16) -> u16 {
    value[key].as_u64().and_then(|n| u16::try_from(n).ok()).unwrap_or(fallback)
}

/// `TerminalInfo`, its Chat key qualified with `computer`.
pub fn read_info(value: &Value, computer: &str) -> Option<TerminalInfo> {
    let id = value["id"].as_str().filter(|id| !id.is_empty())?;
    let chat = value["chatId"].as_str()?;
    Some(TerminalInfo {
        id: id.into(),
        chat: qualify_key(Some(computer), chat).unwrap_or_else(|_| chat.to_owned()).into(),
        title: text(value, "title"),
        cwd: text(value, "cwd"),
        label: text(value, "label"),
        busy: value["busy"] == true,
        cols: cells(value, "cols", 80),
        rows: cells(value, "rows", 24),
        created_at: value["createdAt"].as_f64().unwrap_or_default(),
    })
}

/// `TerminalRead`.
pub fn read_output(value: &Value, computer: &str) -> TerminalRead {
    TerminalRead {
        offset: value["offset"].as_u64().unwrap_or_default(),
        data: value["data"].as_str().unwrap_or_default().to_owned(),
        reset: value["reset"] == true,
        ended: value["ended"] == true,
        terminal: value.get("terminal").and_then(|info| read_info(info, computer)),
    }
}

/// `TerminalProfiles`.
pub fn read_profiles(value: &Value) -> TerminalProfiles {
    TerminalProfiles {
        shells: value["shells"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|shell| Some(TerminalShell { file: shell["file"].as_str()?.into(), label: text(shell, "label") }))
            .collect(),
        default_shell: text(value, "defaultShell"),
        selected_shell: value["selectedShell"].as_str().map(Arc::from),
    }
}
