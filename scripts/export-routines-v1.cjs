const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { chatInProject, projectOfKey, sessionIdFromKey } = require("@milagre/shared/agent-runs");
const { scopeFromKey, validLinkId } = require("@milagre/shared/chat-scopes");
const { readSavedAccounts } = require("../packages/core/src/accounts.cjs");
const { dbFile } = require("../packages/core/src/chat-db.cjs");
const { stateFile } = require("../packages/core/src/project-store.cjs");

function savedChats(project) {
  const { sessions } = JSON.parse(fs.readFileSync(stateFile(project), "utf8"));
  if (!sessions || typeof sessions !== "object" || Array.isArray(sessions)) throw new Error(`Cannot verify saved Chats in ${project}.`);
  return sessions;
}

function accountChats(project, link) {
  const file = stateFile(project);
  try {
    if (fs.lstatSync(file, { throwIfNoEntry: false })) return savedChats(project);
    if (link && !fs.lstatSync(project, { throwIfNoEntry: false })) return {};
    if (!fs.statSync(project).isDirectory()) throw new Error("Project folder unavailable.");
    const directory = path.dirname(file);
    if (!fs.lstatSync(directory, { throwIfNoEntry: false })) return {};
    const files = fs.readdirSync(directory);
    if (files.some((name) => name.startsWith("coordination.json."))) throw new Error("A saved coordination file remains.");
    if (!files.includes("chats.db")) {
      if (files.some((name) => name.startsWith("chats.db-"))) throw new Error("Chat database files remain.");
      return {};
    }
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(dbFile(project), { readOnly: true });
    try {
      if (db.prepare("SELECT 1 FROM messages UNION ALL SELECT 1 FROM dropped_messages UNION ALL SELECT 1 FROM dropped_chats LIMIT 1").get())
        throw new Error("chats.db still contains Chat data.");
      return {};
    } finally {
      db.close();
    }
  } catch (cause) {
    throw new Error(`Cannot verify saved Chats in ${project}. Check ${file} before downgrading. ${cause.message}`, { cause });
  }
}

function savedScopes(dataDir, accounts, routines) {
  const keys = new Set([...Object.keys(accounts.scopes), ...Object.keys(accounts.assignmentIds ?? {})]);
  const read = (name, fallback) => {
    const file = path.join(dataDir, name);
    return fs.lstatSync(file, { throwIfNoEntry: false }) ? JSON.parse(fs.readFileSync(file, "utf8")) : fallback;
  };
  const registry = read("project-registry.json", { projects: [] });
  const recent = read("recent-projects.json", []);
  if (!Array.isArray(registry.projects) || !Array.isArray(recent)) throw new Error("Cannot verify saved Projects.");
  for (const project of [...registry.projects, ...recent]) keys.add(project.path);
  const home = process.env.MILAGRE_CHATS_HOME || path.join(require("node:os").homedir(), ".milagre", "chats");
  if (fs.lstatSync(home, { throwIfNoEntry: false })) keys.add(home);
  const links = path.join(dataDir, "links");
  if (fs.lstatSync(links, { throwIfNoEntry: false })) {
    for (const id of fs.readdirSync(links)) if (validLinkId(id)) keys.add(`milagre-link:${id}`);
  }
  for (const { target } of routines ?? read("routines.json", { routines: [] }).routines) {
    if (target?.kind === "chat" && target.chatId?.includes("#")) keys.add(projectOfKey(target.chatId));
  }
  return keys;
}

function verifyAccountRetries(dataDir, routines) {
  if (!dataDir || !fs.statSync(dataDir).isDirectory()) throw new Error("Provide the host's data directory.");
  const accounts = readSavedAccounts(path.join(dataDir, "accounts", "accounts.json"));
  for (const key of savedScopes(dataDir, accounts, routines)) {
    const ids = accounts.assignmentIds?.[key];
    const scope = scopeFromKey(key);
    if (scope.kind === "link" ? !validLinkId(scope.linkId) : !path.isAbsolute(key)) throw new Error(`Cannot verify Account assignments for ${key}.`);
    const project = scope.kind === "link" ? path.join(dataDir, "links", scope.linkId) : key;
    for (const session of Object.values(accountChats(project, scope.kind === "link"))) {
      const pending = session.limitResume;
      if (!pending || (!ids && pending.assignmentId == null)) continue;
      const current = ids?.[pending.provider];
      if (!pending.provider || current !== pending.assignmentId)
        throw new Error(
          `Chat ${session.id} in ${key} has a retry from a previous Account assignment. Cancel it and save in the current host before downgrading.`,
        );
      if (current)
        throw new Error(
          `Chat ${session.id} in ${key} has a pending retry tied to its Account assignment. An older host can lose that assignment ID. Let the retry finish or cancel it and save before downgrading.`,
        );
    }
  }
}

function verifyRunners(source, state) {
  const file = path.join(path.dirname(source), "babysit-angelo.json");
  const bindings = JSON.parse(fs.readFileSync(file, "utf8")).routines;
  const watches = state.routines.filter(
    (routine) =>
      routine.angelo ||
      (routine.enabled === false &&
        Number.isFinite(routine.completedAt) &&
        routine.completedAt > 0 &&
        routine.trigger?.kind === "pull-request" &&
        routine.target?.kind === "chat" &&
        bindings?.[routine.id]?.runner != null),
  );
  const projects = new Map();
  for (const watch of watches) {
    const entry = bindings?.[watch.id];
    const origin = watch.target?.chatId;
    if (!origin || entry?.origin !== origin) throw new Error(`Cannot verify the runner for ${watch.name}. Restore its matching babysit-angelo.json.`);
    const project = projectOfKey(origin);
    if (!path.isAbsolute(project) || !chatInProject(project, origin)) throw new Error(`Invalid origin for ${watch.name}.`);
    if (!projects.has(project)) projects.set(project, savedChats(project));
    const sessions = projects.get(project);
    if (entry.runner != null && (entry.runner === origin || !sessions[sessionIdFromKey(entry.runner)]))
      throw new Error(`Cannot verify the saved runner for ${watch.name}.`);
    const runners = new Set();
    for (const id of [entry.runner, ...(state.runs[watch.id] ?? []).map((run) => run.chatId)]) {
      if (id == null || id === origin) continue;
      if (!chatInProject(project, id)) throw new Error(`Invalid runner for ${watch.name}.`);
      runners.add(sessionIdFromKey(id));
    }
    for (const [id, session] of Object.entries(sessions)) {
      if (!runners.has(Number(id)) && session.routine?.routineId !== watch.id) continue;
      if (session.id !== Number(id)) throw new Error(`Cannot verify the saved runner for ${watch.name}.`);
      if (session.limitResume || session.limitTurn || session.resumeTurn || session.queued?.length)
        throw new Error(
          `${watch.name} cannot be exported. Its runner still has saved work. Clear queued and interrupted work in the current host before removing the watch. Do not downgrade until you can verify it is clear.`,
        );
    }
  }
  if (Object.entries(bindings).some(([id, entry]) => entry.runner && !watches.some((watch) => watch.id === id)))
    throw new Error("Cannot verify a runner without its Angelo watch. Restore the matching Routine store.");
  return bindings;
}

function publishCopy(destination, state) {
  const temporary = path.join(path.dirname(destination), `.routines-${randomUUID()}.tmp`);
  const fd = fs.openSync(temporary, "wx", 0o600);
  try {
    try {
      fs.writeFileSync(fd, JSON.stringify(state));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.linkSync(temporary, destination);
  } finally {
    try {
      fs.unlinkSync(temporary);
    } catch (error) {
      console.warn("Could not remove temporary Routine export", temporary, error.message);
    }
  }
}

function exportRoutines(source, destination) {
  if (!source || !destination) throw new Error("Provide the current routines.json and a new output path.");
  const state = JSON.parse(fs.readFileSync(source, "utf8"));
  if (state.version !== 2 || !Array.isArray(state.routines) || !state.runs) throw new Error("Expected a version 2 Routine store.");
  if (Object.values(state.runs).some((runs) => runs.some((run) => run.status === "running"))) throw new Error("Finish active Runs before exporting.");
  const bindings = verifyRunners(source, state);
  verifyAccountRetries(path.dirname(source), state.routines);
  const stopped = [];
  for (const routine of state.routines) {
    if (!routine.angelo) continue;
    if (routine.trigger.kind !== "pull-request") throw new Error("Unexpected Angelo Routine.");
    delete routine.angelo;
    if (routine.completedAt || bindings[routine.id].mode === "chat") continue;
    routine.enabled = false;
    routine.completedAt = Date.now();
    routine.completedReason = "downgrade";
    routine.updatedAt = routine.completedAt;
    routine.nextRunAt = null;
    delete state.queues?.[routine.id];
    delete state.seen?.[routine.id];
    delete state.pullRequests?.[routine.id];
    stopped.push(routine.id);
  }
  state.version = 1;
  publishCopy(destination, state);
  return stopped;
}

if (require.main === module && process.argv[2] === "--check-accounts") {
  verifyAccountRetries(process.argv[3]);
  console.log("No saved retries depend on Account assignment IDs.");
} else if (require.main === module) {
  const stopped = exportRoutines(process.argv[2], process.argv[3]);
  console.log(`Exported version 1. Ended ${stopped.length} Angelo watches in the copy.`);
}

module.exports = { exportRoutines, verifyAccountRetries };
