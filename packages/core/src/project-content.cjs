const fs = require("node:fs/promises");
const fsSync = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { TRANSCRIPT_TAIL, withTranscriptTail } = require("@milagre/shared/subagent-transcript");
const { subagentFinished } = require("@milagre/shared/project-edits");
const { decodeImages } = require("./image-input.cjs");
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const inside = (root, target) => target === root || target.startsWith(root + path.sep);
const SIDECAR = /^[a-f0-9]{64}\.json$/;

async function contentDirectory(projectPath, folder) {
  const root = await fs.realpath(projectPath);
  const metadata = path.join(root, ".milagre");
  await fs.mkdir(metadata, { recursive: true });
  if (!inside(root, await fs.realpath(metadata))) throw new Error("Project content directory is outside the Project");
  const directory = path.join(metadata, folder);
  await fs.mkdir(directory, { recursive: true });
  if (!inside(metadata, await fs.realpath(directory))) throw new Error("Project content directory is outside the Project");
  return directory;
}

async function writeContent(projectPath, folder, bytes, extension, resolved) {
  const directory = resolved ?? (await contentDirectory(projectPath, folder));
  const name = `${digest(bytes)}.${extension}`;
  const file = path.join(directory, name);
  const temporary = path.join(directory, `.${name}.${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temporary, bytes, { flag: "wx", mode: 0o600 });
    try {
      await fs.link(temporary, file);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const real = await fs.realpath(file);
      if (!inside(directory, real) || digest(await fs.readFile(real)) !== digest(bytes))
        throw new Error("Stored Project content does not match its reference", { cause: error });
    }
  } finally {
    await fs.rm(temporary, { force: true });
  }
  return file;
}

async function storeImages(projectPath, images = []) {
  const decoded = decodeImages(images);
  return Promise.all(
    images.map(async (image, index) => {
      const { bytes, mime } = decoded[index];
      const extension = mime === "image/jpeg" ? "jpg" : mime.slice("image/".length);
      const stored = await writeContent(projectPath, "images", bytes, extension);
      const { dataUrl: _dataUrl, path: uploaded, ...rest } = image;
      const original = typeof image.sourcePath === "string" && image.sourcePath ? image.sourcePath : uploaded;
      return { ...rest, path: stored, ...(original ? { sourcePath: original } : {}) };
    }),
  );
}

async function migrateImages(projectPath, state) {
  let changed = false;
  const messages = [];
  for (const message of state.messages ?? []) {
    if (!message.images?.some((image) => typeof image.dataUrl === "string")) {
      messages.push(message);
      continue;
    }
    const images = [];
    for (const image of message.images) {
      if (typeof image.dataUrl !== "string") {
        images.push(image);
        continue;
      }
      try {
        images.push((await storeImages(projectPath, [image]))[0]);
        changed = true;
      } catch {
        images.push(image);
      }
    }
    messages.push({ ...message, images });
  }
  return changed ? { ...state, messages } : state;
}

async function compactSubagents(projectPath, state, tracker = {}) {
  if (!state.sessions) return state;
  const { known, next } = tracker;
  let directory;
  let existing;
  const sessions = {};
  for (const [id, session] of Object.entries(state.sessions)) {
    if (!session.subagents?.length) {
      sessions[id] = session;
      continue;
    }
    const subagents = [];
    for (const held of session.subagents) {
      const stub = unloaded.get(held?.transcript);
      if (stub?.projectPath === projectPath) {
        const { transcriptLength: _length, transcriptFile: _file, transcriptFiles: _files, ...rest } = held;
        subagents.push({ ...rest, ...stub.saved, transcript: stub.rows });
        continue;
      }
      const agent = stub ? await loadSubagent(held) : held;
      if (!agent.transcript?.length) {
        subagents.push(agent);
        continue;
      }
      let bytes = null;
      let hash = transcriptDigests.get(agent.transcript);
      if (!hash) {
        bytes = JSON.stringify(agent.transcript);
        hash = digest(bytes);
        transcriptDigests.set(agent.transcript, hash);
      }
      const key = `${id}/${agent.id}`;
      if (known?.get(key) === hash) existing ??= new Set(await fs.readdir(path.join(projectPath, ".milagre", "subagents")).catch(() => []));
      if (known?.get(key) !== hash || !existing.has(`${hash}.json`)) {
        directory ??= await contentDirectory(projectPath, "subagents");
        await writeContent(projectPath, "subagents", (bytes ??= JSON.stringify(agent.transcript)), "json", directory);
        tracker.wrote = true;
      }
      next?.set(key, hash);
      subagents.push({ ...agent, ...savedRefs(agent, `${hash}.json`), transcript: [compactRow(agent.transcript.at(-1))] });
    }
    sessions[id] = { ...session, subagents };
  }
  return { ...state, sessions };
}

const INLINE_DETAIL = 1024;
const PR_COMMAND = /\bgh\s+pr\s+(create|merge)\b/;
const keepsDetail = (step, index, thought) =>
  step.detail.length <= INLINE_DETAIL || index === thought || (step.kind === "shell" && PR_COMMAND.test(step.detail));
const isDetails = (value) => value && typeof value === "object" && !Array.isArray(value) && Object.values(value).every((detail) => typeof detail === "string");

async function readDetailFile(directory, name) {
  if (typeof name !== "string" || !SIDECAR.test(name)) throw new Error("Invalid details reference");
  const file = await fs.realpath(path.join(directory, name));
  if (!inside(directory, file)) throw new Error("Invalid details path");
  const bytes = await fs.readFile(file);
  if (digest(bytes) + ".json" !== name) throw new Error("Invalid details hash");
  const details = JSON.parse(bytes);
  if (!isDetails(details)) throw new Error("Invalid details");
  return details;
}

async function compactDetails(projectPath, state, { previous, tracker = {} } = {}) {
  const known = previous ? new Set(previous) : null;
  let directory;
  let changed = false;
  const messages = [];
  for (const message of state.messages ?? []) {
    const steps = known?.has(message) ? null : message.steps;
    const thought = steps?.findLastIndex((step) => step.kind === "thinking" && step.detail?.trim()) ?? -1;
    if (!steps?.some((step, index) => typeof step.detail === "string" && step.status !== "running" && !keepsDetail(step, index, thought))) {
      messages.push(message);
      continue;
    }
    directory ??= await contentDirectory(projectPath, "details");
    const details = message.detailFile ? await readDetailFile(directory, message.detailFile).catch(() => null) : {};
    if (!details) {
      messages.push(message);
      continue;
    }
    const slim = steps.map((step, index) => {
      if (typeof step.detail !== "string" || step.status === "running" || keepsDetail(step, index, thought)) return step;
      details[step.id] = step.detail;
      const { detail: _moved, ...rest } = step;
      return { ...rest, hasDetail: true };
    });
    const bytes = JSON.stringify(details);
    await writeContent(projectPath, "details", bytes, "json", directory);
    tracker.wrote = true;
    messages.push({ ...message, steps: slim, detailFile: `${digest(bytes)}.json` });
    changed = true;
  }
  return changed ? { ...state, messages } : state;
}

async function withDetails(projectPath, message) {
  if (!message?.detailFile) return message;
  let details;
  try {
    details = await readDetailFile(await contentDirectory(projectPath, "details"), message.detailFile);
  } catch {
    return message;
  }
  const { detailFile: _file, ...rest } = message;
  return {
    ...rest,
    steps: (message.steps ?? []).map(({ hasDetail, ...step }) =>
      typeof details[step.id] === "string" ? { ...step, detail: details[step.id] } : hasDetail ? { ...step, hasDetail } : step,
    ),
  };
}

async function restoreDetails(projectPath, state) {
  if (!state.messages?.some((message) => message.detailFile)) return state;
  return { ...state, messages: await Promise.all(state.messages.map((message) => withDetails(projectPath, message))) };
}

function referencedDetails(state) {
  return new Set((state.messages ?? []).map((message) => message.detailFile).filter((name) => typeof name === "string"));
}

const transcriptDigests = new WeakMap();

function referencedSidecars(state) {
  const refs = new Set();
  for (const session of Object.values(state.sessions ?? {}))
    for (const agent of session.subagents ?? [])
      for (const ref of [agent.transcriptFile, ...(agent.transcriptFiles ?? [])]) if (typeof ref === "string") refs.add(ref);
  return refs;
}

async function sweepSubagentContent(projectPath, referenced, options) {
  return sweepContent(projectPath, "subagents", referenced, options);
}

async function sweepDetailContent(projectPath, referenced, options) {
  return sweepContent(projectPath, "details", referenced, options);
}

async function sweepContent(projectPath, folder, referenced, { minAgeMs = 0, now = Date.now } = {}) {
  try {
    const root = await fs.realpath(projectPath);
    const metadata = path.join(root, ".milagre");
    const directory = path.join(metadata, folder);
    let real;
    try {
      real = await fs.realpath(directory);
    } catch {
      return 0;
    }
    if (real !== directory || !inside(root, await fs.realpath(metadata))) return 0;
    let removed = 0;
    for (const name of await fs.readdir(directory)) {
      if (!SIDECAR.test(name) || referenced.has(name)) continue;
      const file = path.join(directory, name);
      const stat = await fs.lstat(file).catch(() => null);
      if (!stat?.isFile() || now() - stat.mtimeMs < minAgeMs) continue;
      await fs.rm(file, { force: true });
      removed++;
    }
    return removed;
  } catch {
    return 0;
  }
}

const HYDRATE_CONCURRENCY = 8;
const POOLED_BYTES = 1024 * 1024;
const WHOLE_TTL_MS = 60 * 1000;
const unloaded = new WeakMap();
let wholeAgents = new WeakMap();
let wholeStates = new WeakMap();
let wholesUsedAt = 0;

const validRef = (name) => typeof name === "string" && SIDECAR.test(name);
const refsOf = (agent) => [...new Set([...(agent.transcriptFiles ?? []), agent.transcriptFile].filter(validRef))];
const compactRow = (row) => ({ ...row, text: row.text.slice(-1000), compact: true });

function savedRefs(agent, name) {
  const refs = [...new Set([...(agent.transcriptFiles ?? []), agent.transcriptFile].filter((ref) => ref && ref !== name))];
  return { transcriptFile: name, ...(refs.length ? { transcriptFiles: refs } : {}) };
}

function parseTranscript(bytes, ref) {
  if (digest(bytes) + ".json" !== ref) throw new Error("Invalid transcript hash");
  const transcript = JSON.parse(bytes);
  if (
    !Array.isArray(transcript) ||
    !transcript.every((row) => typeof row.id === "string" && typeof row.text === "string" && ["message", "tool"].includes(row.kind))
  )
    throw new Error("Invalid transcript");
  return transcript;
}

const ROW_START = Buffer.from('{"id":"');

function closingQuote(bytes, open) {
  for (let at = bytes.indexOf(0x22, open + 1); at >= 0; at = bytes.indexOf(0x22, at + 1)) {
    let slashes = 0;
    while (bytes[at - 1 - slashes] === 0x5c) slashes++;
    if (slashes % 2 === 0) return at;
  }
  return -1;
}

/**
 * A saved transcript's row count, ids and last `count` rows without parsing the rest, or null when it isn't the
 * `[{"id":"…",…},…]` with unique ids that compactSubagents writes, for the caller to parse it whole.
 */
function scanTranscript(bytes, count) {
  let at = 0;
  while (at < bytes.length && bytes[at] <= 0x20) at++;
  if (bytes[at++] !== 0x5b) return null;
  const ids = new Set();
  const spans = [];
  let depth = 0,
    start = 0;
  for (; at < bytes.length; at++) {
    const byte = bytes[at];
    if (byte === 0x22) {
      at = closingQuote(bytes, at);
      if (at < 0) return null;
    } else if (byte === 0x7b || byte === 0x5b) {
      if (depth === 0) {
        if (byte !== 0x7b || ROW_START.compare(bytes, at, at + ROW_START.length) !== 0) return null;
        const close = bytes.indexOf(0x22, at + ROW_START.length);
        const id = close < 0 ? null : bytes.toString("utf8", at + ROW_START.length, close);
        if (id === null || id.includes("\\") || ids.has(id)) return null;
        ids.add(id);
        start = at;
      }
      depth++;
    } else if (byte === 0x7d || byte === 0x5d) {
      if (depth === 0) {
        if (byte !== 0x5d || bytes.subarray(at + 1).some((rest) => rest > 0x20)) return null;
        const tail = spans.map(([from, to]) => JSON.parse(bytes.toString("utf8", from, to)));
        if (!tail.every((row) => typeof row.id === "string" && typeof row.text === "string" && ["message", "tool"].includes(row.kind))) return null;
        return { length: ids.size, ids, tail };
      }
      if (--depth === 0) {
        spans.push([start, at + 1]);
        if (spans.length > count) spans.shift();
      }
    }
  }
  return null;
}

async function readFileInto(file, buffers, use) {
  const handle = await fs.open(file);
  try {
    const { size } = await handle.stat();
    let buffer = buffers.pop();
    if (!buffer || buffer.length < size) buffer = Buffer.allocUnsafeSlow(Math.max(size, POOLED_BYTES));
    try {
      const { bytesRead } = await handle.read(buffer, 0, size, 0);
      return use(buffer.subarray(0, bytesRead));
    } finally {
      buffers.push(buffer);
    }
  } finally {
    await handle.close();
  }
}

/** A finished subagent's single saved transcript as its tail and length, or null to read it whole. */
async function readTranscriptTail(directory, ref, buffers) {
  const file = await fs.realpath(path.join(directory, ref));
  if (!inside(directory, file)) throw new Error("Invalid transcript path");
  return readFileInto(file, buffers, (bytes) => {
    if (digest(bytes) + ".json" !== ref) throw new Error("Invalid transcript hash");
    return scanTranscript(bytes, TRANSCRIPT_TAIL);
  });
}

async function readTranscript(directory, ref, buffers) {
  const file = await fs.realpath(path.join(directory, ref));
  if (!inside(directory, file)) throw new Error("Invalid transcript path");
  if (!buffers) return parseTranscript(await fs.readFile(file), ref);
  return readFileInto(file, buffers, (bytes) => parseTranscript(bytes, ref));
}

function readTranscriptSync(projectPath, ref) {
  const root = fsSync.realpathSync(projectPath);
  const directory = fsSync.realpathSync(path.join(root, ".milagre", "subagents"));
  const file = fsSync.realpathSync(path.join(directory, ref));
  if (!inside(root, directory) || !inside(directory, file)) throw new Error("Invalid transcript path");
  return parseTranscript(fsSync.readFileSync(file), ref);
}

function union(parts, own) {
  const entries = new Map();
  for (const rows of [...parts, own ?? []]) for (const row of rows) if (!row.compact || !entries.has(row.id)) entries.set(row.id, row);
  return [...entries.values()];
}

const isUnloaded = (agent) => unloaded.has(agent?.transcript);

function loadedAgent(agent, stub, { parts, failed }) {
  const { transcriptLength: _length, ...rest } = agent;
  return { ...rest, transcript: union(parts, stub.rows), ...(failed.length ? { transcriptFiles: failed } : {}) };
}

function unload(agent, whole, stub, length = whole.length) {
  const tail = whole.slice(-TRANSCRIPT_TAIL);
  unloaded.set(tail, stub);
  return { ...agent, transcript: tail, transcriptLength: length };
}

async function hydrateSubagents(projectPath, state, { unloadFinished = false } = {}) {
  let resolved;
  const directoryOf = () => (resolved ??= contentDirectory(projectPath, "subagents"));
  const buffers = [];
  const tasks = [];
  for (const session of Object.values(state.sessions ?? {})) {
    for (const [index, agent] of (session.subagents ?? []).entries()) {
      const refs = refsOf(agent);
      if (refs.length) tasks.push({ session, index, agent, refs });
    }
  }
  const hydrate = async ({ session, index, agent, refs }) => {
    const rows = agent.transcript ?? [];
    if (unloadFinished && refs.length === 1 && subagentFinished(agent)) {
      const scanned = await readTranscriptTail(await directoryOf(), refs[0], buffers).catch(() => null);
      if (scanned && scanned.length > TRANSCRIPT_TAIL && rows.every((row) => row.compact && scanned.ids.has(row.id))) {
        const { transcriptFile: _file, transcriptFiles: _files, ...rest } = agent;
        session.subagents[index] = unload(rest, scanned.tail, { projectPath, saved: savedRefs({ transcriptFiles: refs }, refs[0]), rows }, scanned.length);
        return;
      }
    }
    const parts = [];
    const missing = [];
    for (const ref of refs) {
      try {
        parts.push(await readTranscript(await directoryOf(), ref, buffers));
      } catch {
        missing.push(ref);
      }
    }
    const transcript = union(parts, rows);
    if (unloadFinished && !missing.length && subagentFinished(agent) && transcript.length > TRANSCRIPT_TAIL) {
      const { transcriptFile: _file, transcriptFiles: _files, ...rest } = agent;
      session.subagents[index] = unload(rest, transcript, { projectPath, saved: savedRefs({ transcriptFiles: refs }, refs.at(-1)), rows });
      return;
    }
    agent.transcript = transcript;
    delete agent.transcriptFile;
    if (missing.length) agent.transcriptFiles = missing;
    else delete agent.transcriptFiles;
  };
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(HYDRATE_CONCURRENCY, tasks.length) }, async () => {
      while (cursor < tasks.length) await hydrate(tasks[cursor++]);
    }),
  );
  return state;
}

async function readSidecars(stub) {
  const parts = [];
  const failed = [];
  const directory = await contentDirectory(stub.projectPath, "subagents").catch(() => null);
  for (const ref of refsOf(stub.saved)) {
    const rows = directory && (await readTranscript(directory, ref).catch(() => null));
    if (rows) parts.push(rows);
    else failed.push(ref);
  }
  return { parts, failed };
}

function readSidecarsSync(stub) {
  const parts = [];
  const failed = [];
  for (const ref of refsOf(stub.saved)) {
    try {
      parts.push(readTranscriptSync(stub.projectPath, ref));
    } catch {
      failed.push(ref);
    }
  }
  return { parts, failed };
}

/** `agent` as it was before its transcript left memory, read back from its sidecars; one that can't be read stays listed, as on open. */
async function loadSubagent(agent) {
  const stub = unloaded.get(agent?.transcript);
  if (!stub) return agent;
  return wholeAgents.get(agent) ?? loadedAgent(agent, stub, await readSidecars(stub));
}

const remember = (agent, whole) => {
  if (!whole.transcriptFiles) wholeAgents.set(agent, whole);
  return whole;
};

function wholeSubagent(agent) {
  return wholeAgents.get(agent) ?? remember(agent, loadedAgent(agent, unloaded.get(agent.transcript), readSidecarsSync(unloaded.get(agent.transcript))));
}

/** `state` with every subagent's whole transcript, for a reader that takes them all; the same object while it lasts. */
function withWholeTranscripts(state) {
  if (!state?.sessions || typeof state.sessions !== "object") return state;
  wholesUsedAt = Date.now();
  let whole = wholeStates.get(state);
  if (whole) return whole;
  let sessions;
  for (const [id, session] of Object.entries(state.sessions))
    if (session?.subagents?.some(isUnloaded))
      (sessions ??= { ...state.sessions })[id] = {
        ...session,
        subagents: session.subagents.map((agent) => (isUnloaded(agent) ? wholeSubagent(agent) : agent)),
      };
  whole = sessions ? { ...state, sessions } : state;
  if (!coldAgents(state).length) wholeStates.set(state, whole);
  return whole;
}

const coldAgents = (state) =>
  Object.values(state?.sessions ?? {}).flatMap((session) => (session?.subagents ?? []).filter((agent) => isUnloaded(agent) && !wholeAgents.has(agent)));

const wholeTranscriptsReady = (state) => !state?.sessions || wholeStates.has(state) || !coldAgents(state).length;

/** Reads the transcripts `withWholeTranscripts` needs for `states` ahead of it, off the event loop, so that call reads none. */
async function prepareWholeTranscripts(states) {
  const agents = [...new Set(states.flatMap(coldAgents))];
  wholesUsedAt = Date.now();
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(HYDRATE_CONCURRENCY, agents.length) }, async () => {
      while (cursor < agents.length) {
        const agent = agents[cursor++];
        remember(agent, await loadSubagent(agent));
      }
    }),
  );
  wholesUsedAt = Date.now();
}

function forgetWholeTranscripts(now = Date.now()) {
  if (now - wholesUsedAt < WHOLE_TTL_MS) return;
  wholeAgents = new WeakMap();
  wholeStates = new WeakMap();
}

async function withLoadedSubagent(state, sessionId, event) {
  const session = event.type === "subagent-update" ? state.sessions?.[sessionId] : undefined;
  const agent = session?.subagents?.find((item) => item.id === event.agent?.id);
  if (!isUnloaded(agent)) return state;
  const whole = await loadSubagent(agent);
  return {
    ...state,
    sessions: { ...state.sessions, [sessionId]: { ...session, subagents: session.subagents.map((item) => (item === agent ? whole : item)) } },
  };
}

/** `state` with each finished subagent whose transcript `known` says the last save wrote ("chat/agent" to digest) held as its tail. */
function unloadSaved(projectPath, state, known) {
  if (!known?.size || !state?.sessions) return state;
  let sessions;
  for (const [id, session] of Object.entries(state.sessions)) {
    let subagents;
    for (const [index, agent] of (session?.subagents ?? []).entries()) {
      if (isUnloaded(agent) || agent.transcriptFiles || !subagentFinished(agent) || !(agent.transcript?.length > TRANSCRIPT_TAIL)) continue;
      const hash = transcriptDigests.get(agent.transcript);
      if (!hash || known.get(`${id}/${agent.id}`) !== hash) continue;
      const tail = withTranscriptTail(agent);
      unloaded.set(tail.transcript, { projectPath, saved: savedRefs(agent, `${hash}.json`), rows: [compactRow(agent.transcript.at(-1))] });
      (subagents ??= [...session.subagents])[index] = tail;
    }
    if (subagents) (sessions ??= { ...state.sessions })[id] = { ...session, subagents };
  }
  return sessions ? { ...state, sessions } : state;
}

module.exports = {
  storeImages,
  migrateImages,
  compactSubagents,
  hydrateSubagents,
  loadSubagent,
  withLoadedSubagent,
  withWholeTranscripts,
  wholeTranscriptsReady,
  prepareWholeTranscripts,
  forgetWholeTranscripts,
  unloadSaved,
  referencedSidecars,
  sweepSubagentContent,
  compactDetails,
  withDetails,
  restoreDetails,
  referencedDetails,
  sweepDetailContent,
  INLINE_DETAIL,
};
