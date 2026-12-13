const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const TOOL_RESULT_LIMIT = 50_000;
const TOOL_RESULTS_DIRECTORY = path.join(fs.realpathSync(os.tmpdir()), "milagre-tool-results");
const KEEP_MS = 24 * 60 * 60 * 1000;

function prune(directory, now) {
  for (const name of fs.readdirSync(directory)) {
    const file = path.join(directory, name);
    try {
      if (now - fs.statSync(file).mtimeMs > KEEP_MS) fs.rmSync(file, { force: true });
    } catch {}
  }
}

/** A tool result small enough for an agent's context: an oversized one is saved whole to a file the agent can read, and only its start is returned. */
function fitToolResult(name, text, { limit = TOOL_RESULT_LIMIT, directory = TOOL_RESULTS_DIRECTORY, now = Date.now() } = {}) {
  if (text.length <= limit) return text;
  const head = `${text.slice(0, limit)}\n\n[Milagre cut this result at ${limit.toLocaleString("en-US")} of ${text.length.toLocaleString("en-US")} characters.`;
  try {
    fs.mkdirSync(directory, { recursive: true });
    prune(directory, now);
    const file = path.join(directory, `${name.replace(/[^\w-]/g, "_")}-${randomUUID()}.txt`);
    fs.writeFileSync(file, text);
    return `${head} The whole result is in ${file}: read it in parts, or ask the tool for less (a limit, range, tab or id).]`;
  } catch {
    return `${head} Ask the tool for less (a limit, range, tab or id).]`;
  }
}

module.exports = { TOOL_RESULT_LIMIT, TOOL_RESULTS_DIRECTORY, fitToolResult };
