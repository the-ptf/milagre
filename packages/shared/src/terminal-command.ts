const SHELL_FENCES = new Set(["bash", "sh", "shell", "zsh", "fish", "powershell", "ps1", "pwsh", "ps", "cmd", "bat", "batch"]);
const SESSION_FENCES = new Set(["console", "terminal", "shellsession", "shell-session"]);
const PROMPT = /^(?:PS [^>]*>|[$#>%])\s?/;

export function terminalCommand(fence: string | undefined, code: string): string | null {
  const language = fence?.trim().split(/\s+/)[0]?.toLowerCase();
  if (!language) return null;
  const lines = code.replace(/\r\n?/g, "\n").split("\n");
  let commands: string[];
  if (SHELL_FENCES.has(language)) commands = lines;
  else if (SESSION_FENCES.has(language)) commands = lines.filter((line) => PROMPT.test(line)).map((line) => line.replace(PROMPT, ""));
  else return null;
  const command = commands.join("\n").trim();
  return command || null;
}
