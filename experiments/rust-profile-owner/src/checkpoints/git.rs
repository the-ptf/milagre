//! git/client.cjs `createGit({ analysisOnly: true }).read.text`: a bounded read that never runs a repository's filters,
//! fsmonitor or hooks.
use std::{
    io::Read,
    process::{Command, Stdio},
    sync::mpsc,
    time::Duration,
};

const READ_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_BUFFER: usize = 16 * 1024 * 1024;

struct Output {
    code: Option<i32>,
    stdout: String,
    stderr: String,
}

fn run(cwd: &str, config: &[String], args: &[&str]) -> Result<Output, String> {
    let mut command = Command::new("git");
    command.current_dir(cwd).arg("-C").arg(cwd).args([
        "--no-pager",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "submodule.recurse=false",
    ]);
    for value in config {
        command.args(["-c", value]);
    }
    for (name, _) in std::env::vars_os() {
        if name
            .to_string_lossy()
            .to_ascii_uppercase()
            .starts_with("GIT_")
        {
            command.env_remove(name);
        }
    }
    command
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = command.spawn().map_err(|error| error.to_string())?;
    let pid = child.id();
    let (mut out, mut err) = (child.stdout.take().unwrap(), child.stderr.take().unwrap());
    let stderr = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = (&mut err)
            .take(MAX_BUFFER as u64 + 1)
            .read_to_end(&mut bytes);
        bytes
    });
    let (sent, done) = mpsc::channel();
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let read = (&mut out)
            .take(MAX_BUFFER as u64 + 1)
            .read_to_end(&mut bytes);
        let _ = sent.send((read, bytes, child.wait()));
    });
    let (read, stdout, status) = match done.recv_timeout(READ_TIMEOUT) {
        Ok(result) => result,
        Err(_) => {
            unsafe { libc::kill(pid as i32, libc::SIGKILL) };
            return Err(format!("git {} timed out", args.join(" ")));
        }
    };
    let stderr = stderr.join().unwrap_or_default();
    read.map_err(|error| error.to_string())?;
    if stdout.len() > MAX_BUFFER || stderr.len() > MAX_BUFFER {
        return Err("stdout maxBuffer length exceeded".into());
    }
    Ok(Output {
        code: status.map_err(|error| error.to_string())?.code(),
        stdout: String::from_utf8_lossy(&stdout).into_owned(),
        stderr: String::from_utf8_lossy(&stderr).into_owned(),
    })
}

fn failure(output: &Output, args: &[&str]) -> String {
    let stderr = output.stderr.trim();
    if stderr.is_empty() {
        format!("Command failed: git {}", args.join(" "))
    } else {
        stderr.to_string()
    }
}

/// `git.text(cwd, args)`: stdout of a successful read, else Git's error text.
pub fn text(cwd: &str, args: &[&str]) -> Result<String, String> {
    let query = [
        "config",
        "--null",
        "--name-only",
        "--get-regexp",
        "^filter\\..*\\.(clean|smudge|process|required)$",
    ];
    let filters = run(cwd, &[], &query)?;
    if !matches!(filters.code, Some(0 | 1)) {
        return Err(failure(&filters, &query));
    }
    let mut drivers: Vec<&str> = Vec::new();
    for name in filters.stdout.split('\0').filter(|name| !name.is_empty()) {
        if let Some((driver, _)) = name.rsplit_once('.') {
            if !drivers.contains(&driver) {
                drivers.push(driver);
            }
        }
    }
    let config: Vec<String> = drivers
        .iter()
        .flat_map(|driver| {
            [
                format!("{driver}.clean="),
                format!("{driver}.smudge="),
                format!("{driver}.process="),
                format!("{driver}.required=false"),
            ]
        })
        .collect();
    let output = run(cwd, &config, args)?;
    if output.code == Some(0) {
        Ok(output.stdout)
    } else {
        Err(failure(&output, args))
    }
}
