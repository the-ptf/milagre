//! project-ignore.cjs `ensureProjectIgnore`: a Git Project's `.milagre/.gitignore` keeps Milagre's runtime state out
//! of Git (and out of checkpoints), written once and never replaced.
use std::{io::Write, os::unix::fs::OpenOptionsExt, path::Path};

const RULES: &str = "# Milagre local runtime state (shared configuration stays visible)
/.gitignore
/.gitignore.*.tmp
/chats.db
/chats.db-*
/coordination.json
/coordination.json.*
/runtime.lock
/runtime.lock.*
/details/
/images/
/subagents/
/runtime/
/worktrees/
";

pub fn ensure(project: &Path) -> std::io::Result<()> {
    let directory = project.join(".milagre");
    if std::fs::symlink_metadata(&directory)?
        .file_type()
        .is_symlink()
    {
        return Ok(());
    }
    let temporary = directory.join(format!(
        ".gitignore.{}.tmp",
        milagre_owner_store::ownership::random_uuid()
    ));
    let result = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&temporary)
        .and_then(|mut file| file.write_all(RULES.as_bytes()))
        .and_then(
            |()| match std::fs::hard_link(&temporary, directory.join(".gitignore")) {
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => Ok(()),
                Err(error)
                    if matches!(
                        error.raw_os_error(),
                        Some(libc::ENOTSUP | libc::EOPNOTSUPP | libc::ENOSYS)
                    ) =>
                {
                    eprintln!(
                        "Milagre couldn't create {}: hard links are unsupported; automatic runtime-state ignore protection was skipped.",
                        directory.join(".gitignore").display()
                    );
                    Ok(())
                }
                other => other,
            },
        );
    let _ = std::fs::remove_file(&temporary);
    result
}
