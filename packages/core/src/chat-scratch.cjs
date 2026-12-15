const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");

// A folder of the Chat's own for temporary files: query dumps, downloaded logs, one-off scripts. Without one, agents
// put them in the user's home folder, and on Windows a /tmp written inside a Python or Node script lands in C:\tmp.
// It is made when the Chat's agent starts, goes when the Chat is deleted, and is swept after MAX_IDLE_MS without a
// session, so an archived Chat's leftovers don't pile up.
const MAX_IDLE_MS = 30 * 24 * 60 * 60 * 1000;
const FOLDER_NAME = /^[a-f0-9]{16}$/;

const folderName = (chatId) => createHash("sha256").update(String(chatId)).digest("hex").slice(0, 16);

// Windows programs and Git Bash both read C:/... paths, while a C:\ path breaks in a shell string and a /c/... or /tmp
// path written inside a script does not reach Windows programs.
const portable = (folder, platform) => (platform === "win32" ? folder.replaceAll("\\", "/") : folder);

function scratchInstructions(folder, platform = process.platform) {
  if (!folder) return "";
  const shown = portable(folder, platform);
  return `Scratch folder: this Chat's temporary files (query results, downloaded logs, one-off scripts, backups taken before a change) go in ${shown} ($MILAGRE_SCRATCH). Never make folders for them in the user's home folder, at the root of a disk or in a Project that isn't the work's own. Make a subfolder per piece of work. Milagre deletes this folder with the Chat and after 30 days without use, so anything the user keeps goes in a Project or a folder they name.${platform === "win32" ? ` In a script (Python, Node, PowerShell) write it as ${shown}, never /tmp or /c/...: Git Bash converts those only in command arguments, and inside a script they land at C:\\tmp or C:\\c.` : ""}`;
}

/** The agent's environment with the scratch folder as MILAGRE_SCRATCH and as its temporary directory. */
function withScratch(env = process.env, folder) {
  if (!folder) return env;
  return { ...env, MILAGRE_SCRATCH: folder, ...Object.fromEntries(TEMP_VARIABLES.map((name) => [name, folder])) };
}

// Owner only: the folder holds query results, production logs and backups, and ~/.milagre/scratch is not under the
// app's private data folder.
const PRIVATE = 0o700;

const TEMP_VARIABLES = ["TMPDIR", "TEMP", "TMP"];

/** The environment without a Chat's scratch folder, for a process several Chats share (OpenCode's server). */
function withoutScratch(env = process.env, fallback = process.env) {
  const { MILAGRE_SCRATCH: folder, ...rest } = env;
  if (!folder) return env;
  for (const name of TEMP_VARIABLES) {
    if (rest[name] !== folder) continue;
    if (fallback[name] && fallback[name] !== folder) rest[name] = fallback[name];
    else delete rest[name];
  }
  return rest;
}

function createChatScratch({ root, now = () => Date.now(), platform = process.platform }) {
  const folderFor = (chatId) => path.join(root, folderName(chatId));
  // One operation per folder at a time, so the sweep never deletes a folder a turn has just prepared.
  const locks = new Map();
  const locked = (folder, fn) => {
    const run = (locks.get(folder) ?? Promise.resolve()).catch(() => {}).then(fn);
    const tail = run.catch(() => {});
    locks.set(folder, tail);
    void tail.then(() => locks.get(folder) === tail && locks.delete(folder));
    return run;
  };
  // A deleted Chat's folder is never made again, even by an advisor that was still starting when the Chat went.
  const deleted = new Set();
  return {
    root,
    folderFor,
    instructions: (folder) => scratchInstructions(folder, platform),
    // Made on demand and touched on every start, so the sweep counts days since the Chat's agent last ran. Null for a
    // deleted Chat.
    prepare(chatId) {
      const folder = folderFor(chatId);
      return locked(folder, async () => {
        if (deleted.has(chatId)) return null;
        await fs.mkdir(folder, { recursive: true, mode: PRIVATE });
        // mkdir leaves an existing folder's mode alone.
        await fs.chmod(folder, PRIVATE);
        const at = new Date(now());
        await fs.utimes(folder, at, at).catch(() => {});
        return folder;
      });
    },
    remove(chatId) {
      deleted.add(chatId);
      const folder = folderFor(chatId);
      return locked(folder, () => fs.rm(folder, { recursive: true, force: true }));
    },
    /** Deletes the folders no agent has started in for `maxIdleMs`; returns how many went. */
    async sweep({ maxIdleMs = MAX_IDLE_MS } = {}) {
      const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
      let removed = 0;
      for (const entry of entries) {
        if (!entry.isDirectory() || !FOLDER_NAME.test(entry.name)) continue;
        const folder = path.join(root, entry.name);
        const gone = await locked(folder, async () => {
          const stat = await fs.stat(folder).catch(() => null);
          if (!stat || now() - stat.mtimeMs < maxIdleMs) return false;
          return fs.rm(folder, { recursive: true, force: true }).then(
            () => true,
            () => false,
          );
        });
        if (gone) removed += 1;
      }
      return removed;
    },
  };
}

// The runtime's scratch folders, beside the No project home (~/.milagre/scratch) so a check that moves that home
// keeps its scratch folders out of the user's too. Old ones are swept once, in the background, at start.
function startChatScratch(root) {
  const scratch = createChatScratch({ root });
  void scratch.sweep().catch((error) => console.warn("Milagre couldn't clear old scratch folders:", error.message));
  return scratch;
}

module.exports = { MAX_IDLE_MS, createChatScratch, scratchInstructions, startChatScratch, withScratch, withoutScratch };
