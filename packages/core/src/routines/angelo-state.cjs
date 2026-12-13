const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { chatInProject, projectOfKey, sessionIdFromKey } = require("@milagre/shared/agent-runs");

const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
function chat(key) {
  if (typeof key !== "string") return false;
  const id = sessionIdFromKey(key);
  const project = projectOfKey(key);
  return Boolean(project) && Number.isSafeInteger(id) && id > 0 && chatInProject(project, key);
}

function validBinding(entry) {
  if (!record(entry) || !chat(entry.origin) || !["chat", "angelo", "ask"].includes(entry.mode)) return false;
  if (entry.runner != null && (!chat(entry.runner) || entry.runner === entry.origin || projectOfKey(entry.runner) !== projectOfKey(entry.origin))) return false;
  if (
    entry.items !== undefined &&
    (!Array.isArray(entry.items) || !entry.items.every((item) => record(item) && typeof item.text === "string" && Number.isFinite(item.at)))
  )
    return false;
  if (entry.end !== undefined && (!record(entry.end) || typeof entry.end.reason !== "string" || !Number.isFinite(entry.end.at))) return false;
  if (entry.pendingReset !== undefined && (typeof entry.pendingReset !== "string" || !entry.runner)) return false;
  return ["held", "notified", "accepted", "dismissed"].every((key) => entry[key] === undefined || typeof entry[key] === "boolean");
}

function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(data), { mode: 0o600 });
    fs.renameSync(temp, file);
  } catch (error) {
    fs.rmSync(temp, { force: true });
    throw error;
  }
}

function watchState(file, store) {
  const where = file && path.join(path.dirname(file), "babysit-angelo.json");
  const data = { routines: Object.create(null) };
  let fault;
  let backup;
  let original;
  if (where) {
    try {
      original = fs.readFileSync(where);
      const saved = JSON.parse(original.toString("utf8"));
      if (!record(saved?.routines)) backup = original;
      else {
        for (const [id, entry] of Object.entries(saved.routines)) {
          if (validBinding(entry)) data.routines[id] = entry;
          else backup = original;
        }
      }
    } catch (error) {
      if (error.code !== "ENOENT") {
        fault = new Error("Cannot read babysit-angelo.json. Restore it and restart the host before changing Angelo watches.", { cause: error });
        console.warn("[babysit]", fault.message);
      }
    }
  }
  for (const routine of store.list({ includeCompleted: true })) {
    if (!routine.angelo || routine.trigger.kind !== "pull-request" || routine.target.kind !== "chat") continue;
    let entry = data.routines[routine.id];
    if (entry?.origin !== routine.target.chatId) {
      if (entry) backup = original;
      entry = { origin: routine.target.chatId, mode: "ask", items: [] };
      data.routines[routine.id] = entry;
    }
    if (routine.completedAt) {
      entry.end ??= { reason: routine.completedReason || "ended", at: routine.completedAt };
    } else {
      delete entry.dismissed;
      delete entry.end;
    }
  }
  function assertWritable() {
    if (fault) throw fault;
  }
  function save(next = data) {
    if (!where) return;
    assertWritable();
    if (backup) {
      const copy = where + "." + randomUUID() + ".bak";
      fs.writeFileSync(copy, backup, { flag: "wx", mode: 0o600 });
      console.warn("[babysit] Preserved invalid watch data in", copy);
      backup = undefined;
    }
    writeAtomic(where, next);
  }
  function savePatch(id, patch) {
    const entry = data.routines[id];
    save({ routines: { ...data.routines, [id]: { ...entry, ...patch } } });
    Object.assign(entry, patch);
  }
  return { data, save, savePatch, assertWritable };
}

module.exports = { watchState };
