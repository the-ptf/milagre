//! git/client.cjs `createGit({ analysisOnly: true }).read`: a bounded read (10 s, 16 MiB, as LIMITS.READ) that never
//! runs a repository's filters, fsmonitor, hooks, external diff, textconv or signature program.
use std::{
    io::Read,
    process::{Command, Stdio},
    sync::mpsc,
    time::Duration,
};

const READ_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_BUFFER: usize = 16 * 1024 * 1024;

/// git/client.cjs `outcome`: what a read reports.
pub struct Run {
    pub ok: bool,
    pub code: Option<i32>,
    pub stdout: String,
    pub message: String,
}

fn kill(pid: u32) {
    // SAFETY: signals the child this module spawned; a pid already reaped only yields ESRCH.
    unsafe { libc::kill(pid as i32, libc::SIGKILL) };
}

/// Reads at most MAX_BUFFER bytes; past that the child is killed, as execFile's maxBuffer does.
fn bounded(mut from: impl Read, pid: u32) -> (std::io::Result<usize>, Vec<u8>) {
    let mut bytes = Vec::new();
    let read = (&mut from)
        .take(MAX_BUFFER as u64 + 1)
        .read_to_end(&mut bytes);
    if bytes.len() > MAX_BUFFER {
        kill(pid);
    }
    (read, bytes)
}

fn failed(message: String) -> Run {
    Run {
        ok: false,
        code: None,
        stdout: String::new(),
        message,
    }
}

/// spawnGit for an analysis-only client. Config values travel as GIT_CONFIG_KEY_n/VALUE_n, which Git reads whole,
/// so a key holding `=` can't spill into its value as it would through `-c`.
fn spawn(cwd: &str, config: &[(String, String)], args: &[&str]) -> Run {
    let mut argv: Vec<&str> = vec![
        "-C",
        cwd,
        "--no-pager",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "submodule.recurse=false",
        "-c",
        "log.showSignature=false",
    ];
    match args.split_first() {
        Some((first, rest)) if matches!(*first, "diff" | "log" | "show") => {
            argv.extend([*first, "--no-ext-diff", "--no-textconv"]);
            argv.extend(rest);
        }
        _ => argv.extend(args),
    }
    let mut command = Command::new("git");
    command.current_dir(cwd).args(&argv);
    for (name, _) in std::env::vars_os() {
        if name
            .to_string_lossy()
            .to_ascii_uppercase()
            .starts_with("GIT_")
        {
            command.env_remove(name);
        }
    }
    if !config.is_empty() {
        command.env("GIT_CONFIG_COUNT", config.len().to_string());
        for (index, (key, value)) in config.iter().enumerate() {
            command
                .env(format!("GIT_CONFIG_KEY_{index}"), key)
                .env(format!("GIT_CONFIG_VALUE_{index}"), value);
        }
    }
    command
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return failed("spawn git ENOENT".into())
        }
        Err(error) => return failed(error.to_string()),
    };
    let pid = child.id();
    let (Some(out), Some(err)) = (child.stdout.take(), child.stderr.take()) else {
        kill(pid);
        let _ = child.wait();
        return failed("git has no output pipes".into());
    };
    let stderr = std::thread::spawn(move || bounded(err, pid).1);
    let (sent, done) = mpsc::channel();
    std::thread::spawn(move || {
        let (read, bytes) = bounded(out, pid);
        let _ = sent.send((read, bytes, child.wait()));
    });
    let command_failed = || format!("Command failed: git {}\n", argv.join(" "));
    let Ok((read, stdout, status)) = done.recv_timeout(READ_TIMEOUT) else {
        kill(pid);
        return failed(command_failed());
    };
    let stderr = stderr.join().unwrap_or_default();
    let stderr_text = String::from_utf8_lossy(&stderr[..stderr.len().min(MAX_BUFFER)]).into_owned();
    let with_stderr = |message: String| {
        let trimmed = stderr_text.trim();
        if trimmed.is_empty() {
            message
        } else {
            trimmed.to_owned()
        }
    };
    if stdout.len() > MAX_BUFFER {
        return failed(with_stderr("stdout maxBuffer length exceeded".into()));
    }
    if stderr.len() > MAX_BUFFER {
        return failed(with_stderr("stderr maxBuffer length exceeded".into()));
    }
    if let Err(error) = read {
        return failed(error.to_string());
    }
    let code = match status {
        Ok(status) => status.code(),
        Err(error) => return failed(error.to_string()),
    };
    let ok = code == Some(0);
    Run {
        ok,
        code,
        stdout: String::from_utf8_lossy(&stdout).into_owned(),
        message: if ok {
            String::new()
        } else {
            with_stderr(command_failed())
        },
    }
}

/// `git.read.run(cwd, args)`: the repository's filter drivers emptied first, as the analysis-only client does.
pub fn read(cwd: &str, args: &[&str]) -> Run {
    let filters = spawn(
        cwd,
        &[],
        &[
            "config",
            "--null",
            "--name-only",
            "--get-regexp",
            "^filter\\..*\\.(clean|smudge|process|required)$",
        ],
    );
    if !filters.ok && filters.code != Some(1) {
        return filters;
    }
    let mut drivers: Vec<&str> = Vec::new();
    for key in filters.stdout.split('\0').filter(|key| !key.is_empty()) {
        let driver = key.rsplit_once('.').map_or(key, |(driver, _)| driver);
        if !drivers.contains(&driver) {
            drivers.push(driver);
        }
    }
    let config: Vec<(String, String)> = drivers
        .iter()
        .flat_map(|driver| {
            [
                (format!("{driver}.clean"), String::new()),
                (format!("{driver}.smudge"), String::new()),
                (format!("{driver}.process"), String::new()),
                (format!("{driver}.required"), "false".to_owned()),
            ]
        })
        .collect();
    spawn(cwd, &config, args)
}

/// `git.text(cwd, args)`: stdout of a successful read, else Git's error text.
pub fn text(cwd: &str, args: &[&str]) -> Result<String, String> {
    let run = read(cwd, args);
    if run.ok {
        Ok(run.stdout)
    } else {
        Err(run.message)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, path::Path};

    fn plain(cwd: &Path, args: &[&str]) {
        let status = Command::new("git")
            .current_dir(cwd)
            .args(args)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("HOME", cwd)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .unwrap();
        assert!(status.success(), "{args:?}");
    }

    #[test]
    fn a_filter_named_with_an_equals_sign_never_runs() {
        let temp = tempfile::tempdir().unwrap();
        let repo = fs::canonicalize(temp.path()).unwrap();
        let marker = repo.join("ran");
        plain(&repo, &["init", "-q"]);
        fs::write(repo.join(".gitattributes"), "t.txt filter=a=b\n").unwrap();
        fs::write(repo.join("t.txt"), "one\n").unwrap();
        plain(&repo, &["add", "t.txt", ".gitattributes"]);
        let clean = format!("touch '{}'; cat", marker.display());
        plain(&repo, &["config", "filter.a=b.clean", &clean]);
        fs::write(repo.join("t.txt"), "two\n").unwrap();
        let run = read(repo.to_str().unwrap(), &["diff", "--", "t.txt"]);
        assert!(run.ok, "{}", run.message);
        assert!(run.stdout.contains("+two"), "{}", run.stdout);
        assert!(!marker.exists(), "the repository's clean filter ran");
        plain(&repo, &["diff", "--", "t.txt"]);
        assert!(
            marker.exists(),
            "outside the analysis client the fixture's filter runs"
        );
    }
}
