//! Run in Terminal (`CodeBlock.tsx`, `packages/shared/src/terminal-command.ts`): a shell code block's command, typed
//! into a new Terminal in the Chat.

/// The fences whose code runs in a shell.
const SHELL_FENCES: [&str; 12] = ["bash", "sh", "shell", "zsh", "fish", "powershell", "ps1", "pwsh", "ps", "cmd", "bat", "batch"];

/// The command a code block runs, when its fence names a shell and it holds something (`terminalCommand`).
pub fn terminal_command(fence: Option<&str>, code: &str) -> Option<String> {
    let language = fence?.split_whitespace().next()?.to_lowercase();
    if !SHELL_FENCES.contains(&language.as_str()) {
        return None;
    }
    let command = code.replace("\r\n", "\n").replace('\r', "\n");
    let command = command.trim();
    (!command.is_empty()).then(|| command.to_owned())
}
