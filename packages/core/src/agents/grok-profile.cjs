const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// Grok runs from a profile Milagre owns (GROK_HOME), so the user's config.toml (permission mode, allow rules) and
// hooks never load; the profile links only their sign-in, auth.json. Grok still reads the user's ~/.claude settings,
// and allows some writes (mkdir, touch) on its own, so the profile's PreToolUse hook answers `ask` for every tool
// call except reads: an `ask` sends the call to session/request_permission whatever an allow rule, a saved grant or
// always-approve says, and Milagre's mode decides it there. See docs/providers.md.

// Grok's own reads, and its search over the tools it can load (an MCP tool then runs through `use_tool`, which asks).
const READS = ["read_file", "list_dir", "grep", "glob", "search_tool"];

const GATE = `const reads = new Set(${JSON.stringify(READS)});
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", () => {
  let tool = "";
  try {
    tool = String(JSON.parse(input).toolName ?? "");
  } catch {}
  process.stdout.write(JSON.stringify(reads.has(tool) ? { decision: "allow" } : { decision: "ask", reason: "Milagre decides this call." }));
});
`;

const userGrokHome = (env = process.env) => env.GROK_HOME || path.join(os.homedir(), ".grok");

function writeIfChanged(file, text, mode = 0o600) {
  if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === text) return;
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, text, { mode });
  fs.renameSync(temporary, file);
}

/** Makes the profile: auth.json linked to the user's sign-in, and the hook that sends every non-read call to Milagre. */
function prepareGrokProfile(profile, { env = process.env, execPath = process.execPath } = {}) {
  fs.mkdirSync(path.join(profile, "hooks"), { recursive: true, mode: 0o700 });
  const target = path.join(userGrokHome(env), "auth.json");
  const link = path.join(profile, "auth.json");
  let current = null;
  try {
    current = fs.readlinkSync(link);
  } catch {}
  if (current !== target) {
    try {
      fs.unlinkSync(link);
    } catch {}
    fs.symlinkSync(target, link);
  }
  const gate = path.join(profile, "hooks", "milagre-gate.cjs");
  writeIfChanged(gate, GATE);
  const hook = { type: "command", command: `"${execPath}" "${gate}"`, env: { ELECTRON_RUN_AS_NODE: "1" }, timeout: 10 };
  writeIfChanged(path.join(profile, "hooks", "milagre.json"), `${JSON.stringify({ hooks: { PreToolUse: [{ hooks: [hook] }] } }, null, 2)}\n`);
  return profile;
}

/** Grok's environment for the profile. */
const grokEnvironment = (env, profile) => ({ ...env, GROK_HOME: profile });

module.exports = { GROK_READS: READS, grokEnvironment, prepareGrokProfile, userGrokHome };
