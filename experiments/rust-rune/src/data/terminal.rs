//! Terminals: the shapes of the host's `terminal:*` methods (`TerminalInfo`, `TerminalRead`, `TerminalProfiles` in
//! `packages/shared/src/terminal.ts`, served by `packages/core/src/terminals.cjs`), and [`FakeShells`], the fixture's
//! stand-in for the host's PTYs: a prompt that echoes what is typed and answers a few commands, so tests and
//! snapshots drive a Terminal without a shell.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

/// `MAX_PER_CHAT` in `terminals.cjs`.
pub const MAX_PER_CHAT: usize = 12;

/// `TerminalInfo`: one Terminal a Chat has open.
#[derive(Clone, Debug, PartialEq)]
pub struct TerminalInfo {
    pub id: Arc<str>,
    /// The Chat key it belongs to (`scope#id`).
    pub chat: Arc<str>,
    /// The program in front: the shell's name, or what runs in it.
    pub title: Arc<str>,
    pub cwd: Arc<str>,
    /// The place it opened in (the Worktree's folder name).
    pub label: Arc<str>,
    /// Something other than the shell runs in front, so closing it asks first.
    pub busy: bool,
    pub cols: u16,
    pub rows: u16,
    pub created_at: f64,
}

/// `TerminalRead`: what a Terminal printed after an offset. Offsets count UTF-16 units, as the host's buffer does.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct TerminalRead {
    pub offset: u64,
    pub data: String,
    /// The reader fell behind the host's buffer: clear the screen and write `data`.
    pub reset: bool,
    /// The shell exited; nothing more comes.
    pub ended: bool,
    pub terminal: Option<TerminalInfo>,
}

/// `TerminalShell`: a shell new Terminals can run.
#[derive(Clone, Debug, PartialEq)]
pub struct TerminalShell {
    pub file: Arc<str>,
    pub label: Arc<str>,
}

/// `TerminalProfiles`: the shells this computer has, its default and the one chosen for new Terminals.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct TerminalProfiles {
    pub shells: Vec<TerminalShell>,
    pub default_shell: Arc<str>,
    pub selected_shell: Option<Arc<str>>,
}

/// `terminal:open`'s request.
#[derive(Clone, Debug, PartialEq)]
pub struct OpenTerminal {
    pub chat: Arc<str>,
    pub cwd: Option<Arc<str>>,
    pub cols: u16,
    pub rows: u16,
    /// Typed into the new shell, as the Run button does.
    pub command: Option<String>,
}

/// Every fake shell the fixture runs, shared by clones of the source.
#[derive(Debug, Default)]
pub struct FakeShells {
    inner: Mutex<Shells>,
}

#[derive(Debug, Default)]
struct Shells {
    next: u64,
    shells: BTreeMap<u64, FakeShell>,
    selected: Option<Arc<str>>,
    inputs: Vec<(Arc<str>, String)>,
    sizes: Vec<(Arc<str>, u16, u16)>,
}

#[derive(Debug)]
struct FakeShell {
    info: TerminalInfo,
    output: String,
    line: String,
    ended: bool,
    escape: Escape,
}

#[derive(Debug, Default, Clone, Copy, PartialEq)]
enum Escape {
    #[default]
    None,
    Start,
    Sequence,
}

const SHELLS: [(&str, &str); 3] = [("/bin/zsh", "zsh"), ("/bin/bash", "bash"), ("/opt/homebrew/bin/fish", "fish")];

impl FakeShells {
    fn with<T>(&self, f: impl FnOnce(&mut Shells) -> T) -> T {
        f(&mut self.inner.lock().unwrap_or_else(|poisoned| poisoned.into_inner()))
    }

    pub fn profiles(&self) -> TerminalProfiles {
        self.with(|s| TerminalProfiles {
            shells: SHELLS.iter().map(|(file, label)| TerminalShell { file: (*file).into(), label: (*label).into() }).collect(),
            default_shell: SHELLS[0].0.into(),
            selected_shell: s.selected.clone(),
        })
    }

    pub fn set_shell(&self, shell: Option<String>) -> anyhow::Result<TerminalProfiles> {
        if let Some(file) = shell.as_deref()
            && !SHELLS.iter().any(|(known, _)| *known == file)
        {
            anyhow::bail!("{file} is not a shell this computer has.");
        }
        self.with(|s| s.selected = shell.map(Into::into));
        Ok(self.profiles())
    }

    /// The Chat's running Terminals, oldest first.
    pub fn list(&self, chat: &str) -> Vec<TerminalInfo> {
        self.with(|s| s.shells.values().filter(|shell| !shell.ended && &*shell.info.chat == chat).map(|shell| shell.info.clone()).collect())
    }

    /// Starts a shell in `cwd`, labelled `label`, and types `request.command` into it.
    pub fn open(&self, request: OpenTerminal, cwd: Arc<str>, label: Arc<str>) -> anyhow::Result<TerminalInfo> {
        let info = self.with(|s| {
            if s.shells.values().filter(|shell| !shell.ended && shell.info.chat == request.chat).count() >= MAX_PER_CHAT {
                anyhow::bail!("A Chat can have at most {MAX_PER_CHAT} Terminals. Close one first.");
            }
            s.next += 1;
            let id = s.next;
            let title = shell_name(s.selected.as_deref());
            let info = TerminalInfo {
                id: format!("terminal-{id}").into(),
                chat: request.chat.clone(),
                title: title.into(),
                cwd,
                label,
                busy: false,
                cols: request.cols.max(2),
                rows: request.rows.max(1),
                created_at: id as f64,
            };
            let mut shell =
                FakeShell { info: info.clone(), output: String::new(), line: String::new(), ended: false, escape: Escape::None };
            shell.prompt();
            s.shells.insert(id, shell);
            Ok(info)
        })?;
        if let Some(command) = request.command {
            self.input(&info.id, &format!("{command}\r"))?;
        }
        Ok(info)
    }

    pub fn read(&self, id: &str, after: u64, limit: Option<u64>) -> anyhow::Result<TerminalRead> {
        self.with(|s| {
            let shell = s.find(id)?;
            let total = utf16_len(&shell.output);
            let reset = after > total;
            let start = if reset { 0 } else { after };
            let (data, end) = slice_units(&shell.output, start, limit);
            Ok(TerminalRead { offset: end, data, reset, ended: shell.ended && end >= total, terminal: Some(shell.info.clone()) })
        })
    }

    pub fn input(&self, id: &str, data: &str) -> anyhow::Result<bool> {
        self.with(|s| {
            s.inputs.push((id.into(), data.to_owned()));
            let shell = s.find_mut(id)?;
            if shell.ended {
                return Ok(false);
            }
            for c in data.chars() {
                shell.key(c);
            }
            Ok(true)
        })
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> anyhow::Result<()> {
        self.with(|s| {
            s.sizes.push((id.into(), cols, rows));
            let shell = s.find_mut(id)?;
            shell.info.cols = cols.max(2);
            shell.info.rows = rows.max(1);
            Ok(())
        })
    }

    pub fn close(&self, id: &str) -> anyhow::Result<()> {
        self.with(|s| {
            let key = s.key(id)?;
            s.shells.remove(&key);
            Ok(())
        })
    }

    /// What each Terminal was sent, oldest first (tests read it).
    pub fn inputs(&self) -> Vec<(Arc<str>, String)> {
        self.with(|s| s.inputs.clone())
    }

    /// The PTY sizes asked for, oldest first.
    pub fn sizes(&self) -> Vec<(Arc<str>, u16, u16)> {
        self.with(|s| s.sizes.clone())
    }

    /// Prints `data` as the program in front would (tests: colours, links, a flood).
    pub fn print(&self, id: &str, data: &str) {
        self.with(|s| {
            if let Ok(shell) = s.find_mut(id) {
                shell.output.push_str(data);
            }
        });
    }
}

impl Shells {
    fn key(&self, id: &str) -> anyhow::Result<u64> {
        self.shells
            .iter()
            .find(|(_, shell)| &*shell.info.id == id)
            .map(|(key, _)| *key)
            .ok_or_else(|| anyhow::anyhow!("That Terminal is closed."))
    }

    fn find(&self, id: &str) -> anyhow::Result<&FakeShell> {
        let key = self.key(id)?;
        Ok(&self.shells[&key])
    }

    fn find_mut(&mut self, id: &str) -> anyhow::Result<&mut FakeShell> {
        let key = self.key(id)?;
        Ok(self.shells.get_mut(&key).expect("found"))
    }
}

fn shell_name(file: Option<&str>) -> String {
    let file = file.unwrap_or(SHELLS[0].0);
    file.rsplit('/').next().unwrap_or(file).to_owned()
}

impl FakeShell {
    fn prompt(&mut self) {
        let label = &self.info.label;
        self.output.push_str(&format!("\x1b[1;32m➜ \x1b[0m \x1b[1;36m{label}\x1b[0m \x1b[1;34mgit:(\x1b[31mmain\x1b[34m)\x1b[0m "));
    }

    fn key(&mut self, c: char) {
        match (self.escape, c) {
            (Escape::Start, '[' | 'O') => self.escape = Escape::Sequence,
            (Escape::Start, _) => self.escape = Escape::None,
            (Escape::Sequence, c) if c.is_ascii_alphabetic() || c == '~' => self.escape = Escape::None,
            (Escape::Sequence, _) => {}
            (Escape::None, '\x1b') => self.escape = Escape::Start,
            (Escape::None, '\r') => self.enter(),
            (Escape::None, '\x7f' | '\x08') => {
                if self.line.pop().is_some() && !self.info.busy {
                    self.output.push_str("\x08 \x08");
                }
            }
            (Escape::None, '\x03') => {
                self.line.clear();
                self.output.push_str("^C\r\n");
                self.idle();
                self.prompt();
            }
            (Escape::None, '\x04') if self.line.is_empty() && !self.info.busy => self.exit(),
            (Escape::None, '\x0c') if !self.info.busy => {
                self.output.push_str("\x1b[H\x1b[2J");
                self.prompt();
                let line = self.line.clone();
                self.output.push_str(&line);
            }
            (Escape::None, c) if c >= ' ' => {
                self.line.push(c);
                self.output.push(c);
            }
            _ => {}
        }
    }

    fn idle(&mut self) {
        self.info.busy = false;
        self.info.title = "zsh".into();
    }

    fn exit(&mut self) {
        self.output.push_str("\r\n[Process completed]\r\n");
        self.ended = true;
    }

    fn enter(&mut self) {
        let line = std::mem::take(&mut self.line);
        self.output.push_str("\r\n");
        if self.info.busy {
            return;
        }
        let line = line.trim();
        let (command, args) = line.split_once(' ').map_or((line, ""), |(command, args)| (command, args.trim()));
        match command {
            "" => {}
            "echo" => self.output.push_str(&format!("{args}\r\n")),
            "pwd" => {
                let cwd = self.info.cwd.clone();
                self.output.push_str(&format!("{cwd}\r\n"));
            }
            "ls" => self.output.push_str("README.md     package.json  \x1b[1;36msrc\x1b[0m           tsconfig.json\r\n"),
            "clear" => self.output.push_str("\x1b[H\x1b[2J"),
            "exit" => return self.exit(),
            "sleep" | "npm" | "node" | "vim" | "top" => {
                self.info.busy = true;
                self.info.title = if command == "npm" { "node".into() } else { command.into() };
                if command == "npm" {
                    let label = self.info.label.clone();
                    let script = args.strip_prefix("run ").unwrap_or(args);
                    self.output.push_str(&format!(
                        "\r\n> {label}@0.1.0 {script}\r\n> vite\r\n\r\n  \x1b[1;32mVITE\x1b[0m \x1b[32mv7.1.4\x1b[0m  ready in \x1b[1m312\x1b[0m ms\r\n\r\n  \x1b[32m➜\x1b[0m  \x1b[1mLocal\x1b[0m:   \x1b[36mhttp://localhost:\x1b[1m5173\x1b[0m\x1b[36m/\x1b[0m\r\n"
                    ));
                }
                return;
            }
            _ => self.output.push_str(&format!("zsh: command not found: {command}\r\n")),
        }
        self.prompt();
    }
}

fn utf16_len(text: &str) -> u64 {
    text.chars().map(|c| c.len_utf16() as u64).sum()
}

/// The text from UTF-16 unit `start`, at most `limit` units of it, and the unit it ends at.
fn slice_units(text: &str, start: u64, limit: Option<u64>) -> (String, u64) {
    let (mut at, mut end) = (0, start);
    let mut out = String::new();
    for c in text.chars() {
        let width = c.len_utf16() as u64;
        if at >= start {
            if limit.is_some_and(|limit| end + width - start > limit) {
                break;
            }
            out.push(c);
            end += width;
        }
        at += width;
    }
    (out, end)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn open(shells: &FakeShells, command: Option<&str>) -> TerminalInfo {
        let request = OpenTerminal { chat: "local:/p#1".into(), cwd: None, cols: 80, rows: 24, command: command.map(str::to_owned) };
        shells.open(request, "/work/app".into(), "app".into()).expect("opens")
    }

    #[test]
    fn a_fake_shell_echoes_what_is_typed_and_answers_commands() {
        let shells = FakeShells::default();
        let info = open(&shells, None);
        let first = shells.read(&info.id, 0, None).unwrap();
        assert!(first.data.contains("app"));
        shells.input(&info.id, "echo hi\r").unwrap();
        let next = shells.read(&info.id, first.offset, None).unwrap();
        assert!(next.data.starts_with("echo hi\r\nhi\r\n"), "{:?}", next.data);
        assert!(!next.reset);
        shells.input(&info.id, "nope\r").unwrap();
        let after = shells.read(&info.id, next.offset, None).unwrap();
        assert!(after.data.contains("zsh: command not found: nope"));
    }

    #[test]
    fn sleep_is_busy_until_interrupted_and_exit_ends_the_shell() {
        let shells = FakeShells::default();
        let info = open(&shells, Some("sleep 10"));
        let busy = shells.read(&info.id, 0, None).unwrap().terminal.unwrap();
        assert!(busy.busy);
        assert_eq!(&*busy.title, "sleep");
        shells.input(&info.id, "\x03").unwrap();
        assert!(!shells.read(&info.id, 0, None).unwrap().terminal.unwrap().busy);
        shells.input(&info.id, "exit\r").unwrap();
        assert!(shells.read(&info.id, 0, None).unwrap().ended);
        assert!(shells.list("local:/p#1").is_empty());
    }

    #[test]
    fn reads_count_utf16_units_and_reset_past_the_end() {
        let shells = FakeShells::default();
        let info = open(&shells, None);
        let start = shells.read(&info.id, 0, None).unwrap();
        assert_eq!(start.offset, utf16_len(&start.data));
        shells.print(&info.id, "😀ab");
        let limited = shells.read(&info.id, start.offset, Some(2)).unwrap();
        assert_eq!(limited.data, "😀");
        assert_eq!(limited.offset, start.offset + 2);
        let reset = shells.read(&info.id, start.offset + 100, None).unwrap();
        assert!(reset.reset);
        assert!(reset.data.starts_with("\x1b[1;32m"));
    }

    #[test]
    fn a_chat_holds_at_most_twelve_terminals() {
        let shells = FakeShells::default();
        for _ in 0..MAX_PER_CHAT {
            open(&shells, None);
        }
        let request = OpenTerminal { chat: "local:/p#1".into(), cwd: None, cols: 80, rows: 24, command: None };
        let error = shells.open(request, "/w".into(), "w".into()).unwrap_err();
        assert_eq!(error.to_string(), "A Chat can have at most 12 Terminals. Close one first.");
    }
}
