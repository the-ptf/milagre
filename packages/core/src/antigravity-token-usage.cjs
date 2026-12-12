const fs = require("node:fs");
const path = require("node:path");
const { database } = require("./chat-db.cjs");

// Antigravity writes no transcript Milagre can read line by line: each session is <sessionId>.db (SQLite) under
// <GEMINI_HOME>/antigravity-acp/conversations, with protobuf blobs in gen_metadata.data and steps.metadata that carry
// the API's own token counts. The field numbers are T3 Code's (apps/server/src/provider/Drivers/antigravityUsageReader.ts),
// checked against agy 1.3.0's schema.

const ROOT = new Set([1]);
const GENERATION = new Set([3, 4, 9, 17, 19, 21]);
const STEP = new Set([1, 8, 9, 24, 28]);
const STEP_MODEL = new Set([1, 8, 12]);
const USAGE = new Set([1, 2, 3, 4, 5, 7, 9, 10, 11, 12]);
const RETRY = new Set([2]);
const TIME_WRAPPER = new Set([4]);
const TIMESTAMP = new Set([1, 2]);
const TRAJECTORY = new Set([2]);
const utf8 = new TextDecoder("utf-8", { fatal: true });

function fields(bytes, wanted) {
  const out = new Map();
  let offset = 0;
  const varint = () => {
    let value = 0;
    for (let shift = 0; shift < 70; shift += 7) {
      const byte = bytes[offset++];
      if (byte === undefined) throw new Error("Truncated varint");
      value += (byte & 127) * 2 ** shift;
      if (byte < 128) return value;
    }
    throw new Error("Invalid varint");
  };
  while (offset < bytes.length) {
    const tag = varint();
    const number = Math.floor(tag / 8);
    const wire = tag % 8;
    if (!number) throw new Error("Invalid field");
    let value;
    if (wire === 0) value = varint();
    else if (wire === 1 || wire === 2 || wire === 5) {
      const length = wire === 2 ? varint() : wire === 1 ? 8 : 4;
      if (length > bytes.length - offset) throw new Error("Truncated field");
      if (wire === 2 && (!wanted || wanted.has(number))) value = bytes.subarray(offset, offset + length);
      offset += length;
      if (value === undefined) continue;
    } else throw new Error("Unsupported wire type");
    if (wanted && !wanted.has(number)) continue;
    const list = out.get(number);
    if (list) list.push(value);
    else out.set(number, [value]);
  }
  return out;
}

const numberAt = (message, key) => {
  const value = message.get(key)?.[0];
  return typeof value === "number" && Number.isSafeInteger(value) ? value : 0;
};
const bytesAt = (message, key) => {
  const value = message.get(key)?.[0];
  return value instanceof Uint8Array ? value : undefined;
};
const nested = (message, key, wanted) => {
  const bytes = bytesAt(message, key);
  return bytes ? fields(bytes, wanted) : new Map();
};
const textAt = (message, key) => {
  const bytes = bytesAt(message, key);
  return bytes ? utf8.decode(bytes).trim() : "";
};
const timestamp = (message) => {
  const seconds = numberAt(message, 1);
  return seconds > 0 ? seconds * 1000 + Math.floor(numberAt(message, 2) / 1_000_000) : null;
};

// Rows that name no model carry only the agent's enum; these are the ones known so far.
const MODEL_IDS = {
  246: "gemini-2.5-pro",
  312: "gemini-2.5-flash",
  313: "gemini-2.5-flash-thinking",
  329: "gemini-2.5-flash-thinking",
  330: "gemini-2.5-flash-lite",
  281: "claude-sonnet-4",
  282: "claude-sonnet-4",
  290: "claude-opus-4",
  291: "claude-opus-4",
  333: "claude-sonnet-4-5",
  334: "claude-sonnet-4-5",
  340: "claude-haiku-4-5",
  341: "claude-haiku-4-5",
  342: "gpt-oss-120b-medium",
  1026: "claude-opus-4-6",
  1035: "claude-sonnet-4-6",
  1016: "gemini-3.1-pro",
  1036: "gemini-3.1-pro",
  1037: "gemini-3.1-pro",
  1018: "gemini-3-flash-preview",
  1084: "gemini-3-flash-preview",
  1047: "gemini-3-flash-preview",
  1020: "gemini-3.5-flash-medium",
  1021: "gemini-3.1-flash-image",
  1050: "gemini-3.1-flash-lite",
  1071: "gemini-3.6-flash-high",
  1072: "gemini-3.6-flash-medium",
  1073: "gemini-3.6-flash-low",
  1132: "gemini-3.5-flash-high",
  1133: "gemini-3.5-flash-high",
  1187: "gemini-3.5-flash-extra-low",
  1196: "gemini-3.6-flash",
  1266: "gemini-3.6-flash",
  1298: "gemini-3.7-flash-high",
  1299: "gemini-3.7-flash-medium",
  1300: "gemini-3.7-flash-low",
  1301: "gemini-3.7-flash-tiered",
  1318: "gemini-3.8-flash-high",
  1319: "gemini-3.8-flash-medium",
  1320: "gemini-3.8-flash-low",
  1322: "gemini-3.8-flash-tiered",
  1402: "claude-opus-5-5",
  1417: "gemini-4-argon",
  1418: "gemini-4-argon",
  1419: "gemini-4-argon",
  1427: "gemini-4-carbon",
  1437: "gemini-4-carbon",
  1525: "gemini-4-hydrogen",
  1526: "gemini-4-hydrogen",
  1527: "gemini-4-hydrogen",
  1532: "gemini-4-neon",
  1533: "gemini-4-neon",
  1537: "gemini-pro-orchestrator-neon",
  1667: "gemini-pro-orchestrator",
  1669: "gemini-4-hydrogen-orchestrator",
  1681: "gemini-pro-orchestrator-argon",
};

const ROUTED = {
  "gemini-3.7-flash-safety-le": "gemini-3.7-flash",
  "gemini-pro-orchestrator-neon": "gemini-4-neon",
  "gemini-pro-orchestrator-argon": "gemini-4-argon",
  "gemini-pro-orchestrator-g1-pro": "gemini-4-argon",
  "gemini-pro-orchestrator": "gemini-4-carbon",
};

/** The model a price list knows: effort and routing variants cost what their base model costs. */
function antigravityModel(model) {
  if (ROUTED[model]) return ROUTED[model];
  if (/^gemini-3-flash-(?:agent(?:-[ab])?|[ab])$/.test(model)) return "gemini-3.5-flash";
  const base = model.replace(/-(?:extra-low|low|medium|high|tiered|control|thinking|agent|orchestrator|trial|n|r)$/, "");
  return base === "gemini-3-flash" ? "gemini-3-flash-preview" : base;
}

function modelName(name) {
  if (!name) return "";
  const normalized = name
    .toLowerCase()
    .replace(/\s*\(([^)]*)\)\s*$/, "-$1")
    .replace(/\s+/g, "-");
  return normalized.startsWith("claude-") ? normalized.replace(/^claude-(\d+(?:\.\d+)?)-(sonnet|opus|haiku)/, "claude-$2-$1").replaceAll(".", "-") : normalized;
}

const isConcrete = (model) => /^(?:gemini-\d|claude-(?:sonnet|opus|haiku)-\d|gpt-)/.test(model) && !/^gemini-3-flash-(?:agent(?:-[ab])?|[ab])$/.test(model);

function metadata(bytes, step) {
  const root = fields(bytes, step ? STEP : ROOT);
  if (!step && !bytesAt(root, 1)) throw new Error("Missing generation metadata");
  const data = step ? root : nested(root, 1, GENERATION);
  const model = step ? nested(data, 24, STEP_MODEL) : data;
  const usage = bytesAt(data, step ? 9 : 4);
  const usages = usage ? [fields(usage, USAGE)] : [];
  for (const retry of data.get(step ? 28 : 17) ?? []) {
    const retryUsage = retry instanceof Uint8Array ? bytesAt(fields(retry, RETRY), 2) : undefined;
    if (retryUsage) usages.push(fields(retryUsage, USAGE));
  }
  const names = [textAt(model, step ? 12 : 19), textAt(model, step ? 8 : 21)].map(modelName);
  return {
    model: names.find(isConcrete) ?? names.find((name) => name && !/^model[_-]/.test(name)) ?? "",
    modelId: numberAt(model, step ? 1 : 3) || (usages[0] ? numberAt(usages[0], 1) : 0),
    at: step
      ? (timestamp(nested(data, 8, TIMESTAMP)) ?? timestamp(nested(data, 1, TIMESTAMP)))
      : timestamp(nested(nested(data, 9, TIME_WRAPPER), 4, TIMESTAMP)),
    usages,
  };
}

function readRows(db, query) {
  return db
    .prepare(query)
    .all()
    .filter((row) => row.data instanceof Uint8Array)
    .sort((a, b) => a.idx - b.idx);
}

function readTables(file) {
  const { DatabaseSync } = database();
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout = 100");
    const tables = new Set(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((row) => row.name),
    );
    const read = (table, query, step) => (tables.has(table) ? readRows(db, query).map((row) => ({ idx: row.idx, entry: metadata(row.data, step) })) : []);
    let started = null;
    if (tables.has("trajectory_metadata_blob")) {
      for (const row of db.prepare("SELECT data FROM trajectory_metadata_blob").all()) {
        if (row.data instanceof Uint8Array) started ??= timestamp(nested(fields(row.data, TRAJECTORY), 2, TIMESTAMP));
      }
    }
    return {
      generations: read("gen_metadata", "SELECT idx, data FROM gen_metadata", false),
      steps: read("steps", "SELECT idx, metadata AS data FROM steps", true),
      started,
    };
  } finally {
    db.close();
  }
}

function learnModels(entries) {
  const learned = new Map();
  for (const { entry } of entries) {
    if (!entry.modelId || !isConcrete(entry.model)) continue;
    const previous = learned.get(entry.modelId);
    if (previous === undefined) learned.set(entry.modelId, entry.model);
    else if (previous !== null && antigravityModel(previous) !== antigravityModel(entry.model)) learned.set(entry.modelId, null);
  }
  return learned;
}

function callOf(usage, entry, generation, learned, at) {
  const modelId = numberAt(usage, 1) || entry.modelId;
  const matches = (meta) => !modelId || meta.modelId === modelId;
  const named = matches(entry) && entry.model ? entry.model : generation && matches(generation) ? generation.model : "";
  const model =
    (isConcrete(named) ? named : "") || learned.get(modelId) || MODEL_IDS[modelId] || named || (modelId ? `antigravity-model-${modelId}` : "antigravity");
  const output = Math.max(numberAt(usage, 3), numberAt(usage, 9) + numberAt(usage, 10));
  return {
    at,
    model: antigravityModel(model),
    input: numberAt(usage, 2),
    cacheRead: numberAt(usage, 5),
    cacheWrite: numberAt(usage, 4),
    output,
    reasoning: Math.min(output, numberAt(usage, 9)),
  };
}

const COUNTS = ["input", "cacheRead", "cacheWrite", "output", "reasoning"];
const signature = (call) => `${call.input}:${call.cacheRead}:${call.cacheWrite}:${call.output}`;

function merge(into, call) {
  for (const count of COUNTS) into[count] = Math.max(into[count], call[count]);
  if (!isConcrete(into.model) && isConcrete(call.model)) into.model = call.model;
}

/**
 * One call per model request in a session database. agy 1.3.0 writes no request ids: a request is its generation's
 * usage, again as that generation's last attempt, and again on the step it produced at another index. So within a
 * session the same counts from a generation's attempts, or from a step and a generation, are one request; ids, where
 * a newer agy writes them, merge the same way. Each call: { at, model, input, cacheRead, cacheWrite, output, reasoning },
 * input without cache reads, reasoning part of output, the model as a price list names it.
 */
function readAntigravityCalls(file, { fallbackAt = 0 } = {}) {
  const { generations, steps, started } = readTables(file);
  const learned = learnModels([...generations, ...steps]);
  const byGeneration = new Map(generations.map(({ idx, entry }) => [idx, entry]));
  const calls = [];
  const byKey = new Map();
  const unclaimed = new Map();
  for (const [step, entries] of [
    [false, generations],
    [true, steps],
  ]) {
    for (const { idx, entry } of entries) {
      const own = new Set();
      for (const usage of entry.usages) {
        const call = callOf(usage, entry, step ? byGeneration.get(idx) : undefined, learned, entry.at ?? started ?? fallbackAt);
        const counts = signature(call);
        if (COUNTS.every((count) => !call[count]) || own.has(counts)) continue;
        own.add(counts);
        const keys = [11, 12, 7].map((key) => textAt(usage, key)).filter(Boolean);
        const same = keys.map((key) => byKey.get(key)).find(Boolean) ?? (step ? unclaimed.get(counts)?.shift() : undefined);
        if (same) merge(same, call);
        else {
          calls.push(call);
          if (!step) unclaimed.set(counts, [...(unclaimed.get(counts) ?? []), call]);
        }
        for (const key of keys) byKey.set(key, same ?? call);
      }
    }
  }
  return calls;
}

/** The folder Antigravity ran a session in, from the sidecar it writes next to the database. */
function readAntigravityCwd(file) {
  let text;
  try {
    text = fs.readFileSync(antigravityMetaFile(file), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return "";
    throw error;
  }
  try {
    const meta = JSON.parse(text);
    return typeof meta?.cwd === "string" ? meta.cwd : "";
  } catch {
    return "";
  }
}

const antigravityMetaFile = (file) => path.join(path.dirname(file), `${path.basename(file, ".db")}.meta`);

module.exports = { antigravityMetaFile, antigravityModel, fields, readAntigravityCalls, readAntigravityCwd };
