const os = require("node:os");
const path = require("node:path");
const { leaseOpenCodeServer, withOpenCodeServer } = require("./agents/opencode-server.cjs");

// OpenCode's account is whatever `opencode auth login` saved (docs/providers.md): Zen's free models run without one,
// and the Go subscription comes with a Console sign-in. Milagre asks OpenCode's own server, never its credential files.

const NO_GO = "Run `opencode auth login` in a terminal and sign in to the OpenCode Console to see your Go usage.";
const OLD_SERVER = "Update OpenCode to see your Go usage.";
const WINDOWS = [
  ["rolling", { id: "go:5h", label: "Go 5-hour", shortLabel: "5h" }],
  ["weekly", { id: "go:weekly", label: "Go weekly", shortLabel: "wk" }],
  ["monthly", { id: "go:monthly", label: "Go monthly", shortLabel: "mo" }],
];

/** OpenCode's data home, where its sign-ins and sessions live. */
const openCodeDataDir = (env = process.env) => path.join(env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"), "opencode");

function inspectOpenCodeAccount() {
  return { state: "ready", email: "" };
}

/** OpenCode is never signed out: Zen's free models need no sign-in. */
async function openCodeLoggedOut() {
  return false;
}

const clamp = (value) => Math.min(100, Math.max(0, Number(value) || 0));
const iso = (ms) => (typeof ms === "number" && ms > 0 ? new Date(ms).toISOString() : null);

/** The Go subscription's 5-hour, weekly and monthly windows, from OpenCode's server. Unavailable without Go. Never throws. */
async function readOpenCodeUsage({ command, env = process.env, lease = leaseOpenCodeServer, now = Date.now } = {}) {
  const done = (status, windows, message) => ({
    provider: "opencode",
    status,
    windows,
    updatedAt: new Date(now()).toISOString(),
    ...(message ? { message } : {}),
  });
  if (!command) return done("unavailable", [], "OpenCode isn't installed.");
  try {
    const answer = await withOpenCodeServer({ command, env, lease }, (server) =>
      server.request("GET", "/api/experimental/usage/limits", { timeoutMs: 10_000 }),
    );
    const go = answer?.data?.go;
    if (!go) return done("unavailable", [], NO_GO);
    const windows = WINDOWS.filter(([name]) => go[name]).map(([name, meta]) => ({
      ...meta,
      usedPercent: go[name].limited ? 100 : clamp(go[name].percent),
      resetsAt: iso(go[name].resetsAt),
    }));
    return windows.length ? done("ok", windows) : done("unavailable", [], NO_GO);
  } catch (error) {
    if (error?.status === 404 || error?.status === 405) return done("unavailable", [], OLD_SERVER);
    return done("error", [], error?.message ? `Couldn't read OpenCode Go usage: ${error.message}` : "Couldn't read OpenCode Go usage.");
  }
}

module.exports = { inspectOpenCodeAccount, openCodeDataDir, openCodeLoggedOut, readOpenCodeUsage };
