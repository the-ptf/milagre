const fs = require("node:fs/promises");
const path = require("node:path");
const {
  migrateImages,
  compactSubagents,
  hydrateSubagents,
  unloadSaved,
  referencedSidecars,
  sweepSubagentContent,
  compactDetails,
  referencedDetails,
  sweepDetailContent,
} = require("./project-content.cjs");
const { MESSAGES_MARKER, isMarker, readRows, storedTop, storedCounts, retainedRefs, writeMessages } = require("./chat-db.cjs");
const { unloadedChats, skippedChats, savedRows, setSavedRows, resetStore, forgetStore, unloadedDetailRefs, forgetRest, retag } = require("./message-store.cjs");
const { withChatSummaries } = require("./chat-summaries.cjs");
const { currentProvider } = require("@milagre/shared/providers");
const stateFile = (projectPath) => path.join(projectPath, ".milagre", "coordination.json");
let counter = 0;

const MAX_PROJECTS = 50;
const settled = new Map();
const SWEEP_MIN_AGE_MS = 60_000;
const swept = new Set();
const seenChats = new Map();
const chatIds = (sessions) => new Set(Object.keys(sessions ?? {}).map(Number));
const isMissingState = (error, projectPath) => error?.code === "ENOENT" && error.path === stateFile(projectPath);

// Chats saved under a provider's earlier id (Ollama's became Pi's) load under the current one.
function withCurrentSessionProviders(state) {
  const sessions = Object.entries(state.sessions ?? {});
  if (!sessions.some(([, session]) => session?.provider !== currentProvider(session?.provider))) return state;
  return {
    ...state,
    sessions: Object.fromEntries(
      sessions.map(([id, session]) => [id, session?.provider ? { ...session, provider: currentProvider(session.provider) } : session]),
    ),
  };
}

function withoutSuggestions(state) {
  if (!Object.values(state.sessions ?? {}).some((session) => session.suggestion !== undefined || session.suggestionTurnId !== undefined)) return state;
  return {
    ...state,
    sessions: Object.fromEntries(
      Object.entries(state.sessions).map(([id, session]) => {
        const { suggestion: _suggestion, suggestionTurnId: _turn, ...rest } = session;
        return [id, rest];
      }),
    ),
  };
}

async function saveProjectState(projectPath, state, { sweepMinAgeMs = SWEEP_MIN_AGE_MS, durable = false } = {}) {
  const tracker = { known: settled.get(projectPath), next: new Map(), wrote: false };
  const details = { wrote: false };
  const compacted = await compactDetails(projectPath, await migrateImages(projectPath, state), { tracker: details });
  const persisted = withoutSuggestions(await compactSubagents(projectPath, compacted, tracker));
  const unloaded = unloadedChats(state);
  const keep = new Set([...unloaded].filter((chat) => Object.hasOwn(persisted.sessions ?? {}, String(chat))));
  const drop = new Set([...unloaded].filter((chat) => !keep.has(chat)));
  const live = chatIds(persisted.sessions);
  const seen = seenChats.get(projectPath) ?? new Set();
  const skipped = skippedChats(projectPath);
  const removable = (chat) => chat === null || chat === undefined || live.has(Number(chat)) || (seen.has(Number(chat)) && !skipped.has(Number(chat)));
  let rows;
  const written = { written: 0, removed: 0, renumbered: false };
  if (Array.isArray(persisted.messages)) {
    if (!savedRows(projectPath))
      await fs.copyFile(stateFile(projectPath), `${stateFile(projectPath)}.before-chats-db`, fs.constants.COPYFILE_EXCL).catch(() => {});
    const leaving = [...seen].filter((chat) => !live.has(chat) && !skipped.has(chat));
    const retiring = leaving.length ? await retiringChats(projectPath, leaving) : new Map();
    rows = await writeMessages(projectPath, persisted.messages, savedRows(projectPath), {
      durable,
      keep,
      drop,
      removable,
      live,
      retiring,
      stats: written,
      commit: (saved, { renumbered }) => {
        setSavedRows(projectPath, saved);
        forgetRest(projectPath, renumbered ? { all: true } : { chats: new Set([...persisted.messages.map((message) => Number(message.session_id)), ...drop]) });
      },
    });
  }
  const contents = JSON.stringify(rows ? { ...persisted, messages: MESSAGES_MARKER } : persisted);
  const directory = path.dirname(stateFile(projectPath));
  await fs.mkdir(directory, { recursive: true });
  const temporary = path.join(directory, `coordination.json.${process.pid}.${++counter}.tmp`);
  try {
    if (durable) {
      const handle = await fs.open(temporary, "w");
      try {
        await handle.writeFile(contents);
        await handle.sync();
      } finally {
        await handle.close();
      }
    } else await fs.writeFile(temporary, contents);
    await fs.rename(temporary, stateFile(projectPath));
    if (durable) await syncDirectory(directory);
  } catch (error) {
    await fs.rm(temporary, { force: true });
    throw error;
  }
  seenChats.set(projectPath, live);
  if (!settled.has(projectPath) && settled.size >= MAX_PROJECTS) {
    const oldest = settled.keys().next().value;
    settled.delete(oldest);
    swept.delete(oldest);
    seenChats.delete(oldest);
    forgetStore(oldest);
  }
  settled.set(projectPath, tracker.next);
  if (tracker.wrote || details.wrote || !swept.has(projectPath)) {
    swept.add(projectPath);
    const retained = (rows && (await retainedRefs(projectPath, live))) || { details: new Set(), chats: [], orphans: false };
    if (!retained.orphans) {
      const sidecars = referencedSidecars(persisted);
      for (const name of referencedSidecars({ sessions: Object.fromEntries(retained.chats.map(({ session }, index) => [index, session ?? {}])) }))
        sidecars.add(name);
      await sweepSubagentContent(projectPath, sidecars, { minAgeMs: sweepMinAgeMs });
    }
    const kept = referencedDetails(persisted);
    for (const name of unloadedDetailRefs(projectPath, state)) kept.add(name);
    for (const name of retained.details) kept.add(name);
    await sweepDetailContent(projectPath, kept, { minAgeMs: sweepMinAgeMs });
  }
  return {
    rowsWritten: written.written,
    rowsRemoved: written.removed,
    sidecarsWritten: tracker.wrote || details.wrote,
    stateBytes: Buffer.byteLength(contents),
  };
}
/** Each leaving Chat's session and Worktree as the last saved coordination.json has them, kept beside its dropped rows. */
async function retiringChats(projectPath, chats) {
  let saved;
  try {
    saved = JSON.parse(await fs.readFile(stateFile(projectPath), "utf8"));
  } catch {
    return new Map();
  }
  const retiring = new Map();
  for (const chat of chats) {
    const session = saved.sessions?.[chat];
    if (session) retiring.set(chat, { session, worktree: saved.worktrees?.[session.worktree_id] ?? null });
  }
  return retiring;
}

async function pastStoredIds(projectPath, state) {
  const top = await storedTop(projectPath);
  return top && !(Number(state.next_id) > top) ? { ...state, next_id: top + 1 } : state;
}

/**
 * For a Project whose coordination.json is missing: `empty`, starting at a `next_id` past every id `chats.db` still holds,
 * or null when it holds nothing. Those rows stay, unread, for a restored coordination.json.
 */
async function missingState(projectPath, empty, { warn = console.warn } = {}) {
  resetStore(projectPath);
  seenChats.set(projectPath, new Set());
  const state = await pastStoredIds(projectPath, empty);
  if (state === empty) return null;
  const stored = await storedCounts(projectPath);
  if (stored?.count)
    warn(
      `${stateFile(projectPath)} is missing, but chats.db still holds ${stored.count} messages from ${stored.chats} Chats. Milagre keeps them; restore coordination.json from a backup to see them again.`,
    );
  return state;
}

/** `skipChats(sessions)`: the Chats whose messages stay on disk; the caller marks them unloaded. */
async function readProjectState(projectPath, { unloadSubagents = false, skipChats } = {}) {
  const raw = await pastStoredIds(projectPath, withoutSuggestions(JSON.parse(await fs.readFile(stateFile(projectPath), "utf8"))));
  resetStore(projectPath);
  seenChats.set(projectPath, chatIds(raw.sessions));
  if (isMarker(raw.messages)) {
    const rows = await readRows(projectPath, { except: skipChats?.(raw.sessions ?? {}) });
    if (!rows) throw new Error(`This Project's messages are kept in ${path.join(projectPath, ".milagre", "chats.db")}, which is missing.`);
    raw.messages = rows.map((row) => row.message);
    setSavedRows(projectPath, new Map(rows.map((row) => [row.message.id, row])));
  }
  const state = await hydrateSubagents(projectPath, withCurrentSessionProviders(raw), { unloadFinished: unloadSubagents });
  return compactDetails(projectPath, state);
}
function unloadSavedSubagents(projectPath, state) {
  return unloadSaved(projectPath, state, settled.get(projectPath));
}
async function compactProjectDetails(projectPath, next, previous) {
  if (next.messages === previous?.messages) return next;
  const compacted = await compactDetails(projectPath, next, { previous: previous?.messages });
  retag(next.messages, compacted.messages);
  return compacted;
}
async function compactProjectState(projectPath, next, previous) {
  return withChatSummaries(await compactProjectDetails(projectPath, next, previous), previous);
}
async function syncDirectory(directory) {
  let handle;
  try {
    handle = await fs.open(directory, "r");
    await handle.sync();
  } catch {
  } finally {
    await handle?.close().catch(() => {});
  }
}
module.exports = {
  saveProjectState,
  readProjectState,
  unloadSavedSubagents,
  compactProjectDetails,
  compactProjectState,
  stateFile,
  isMissingState,
  missingState,
  syncDirectory,
};
