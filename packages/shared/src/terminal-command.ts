const SHELL_FENCES = new Set(["bash", "sh", "shell", "zsh", "fish", "powershell", "ps1", "pwsh", "ps", "cmd", "bat", "batch"]);

export function terminalCommand(fence: string | undefined, code: string): string | null {
  const language = fence?.trim().split(/\s+/)[0]?.toLowerCase();
  if (!language || !SHELL_FENCES.has(language)) return null;
  const command = code.replace(/\r\n?/g, "\n").trim();
  return command || null;
}
