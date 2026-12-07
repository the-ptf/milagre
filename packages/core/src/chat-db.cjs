const fs = require("node:fs/promises");
const fsSync = require("node:fs");
const path = require("node:path");

const MESSAGES_MARKER = Object.freeze({ storedIn: "chats.db", format: 2 });
const isMarker = (value) => Boolean(value && typeof value === "object" && !Array.isArray(value) && value.storedIn === "chats.db");
const dbFile = (projectPath) => path.join(projectPath, ".milagre", "chats.db");
const NONE = Object.freeze(new Set());

let sqlite;
/** node:sqlite, loaded once without its "experimental" warning (Node 24 still marks it so; Electron 44 ships it). */
function database() {
  if (!sqlite) {
    const emit = process.emitWarning;
    process.emitWarning = (warning, ...rest) => {
      if (String(warning?.message ?? warning).includes("SQLite is an experimental feature")) return;
      return emit.call(process, warning, ...rest);
    };
    try {
      sqlite = require("node:sqlite");
    } finally {
      process.emitWarning = emit;
    }
  }
  return sqlite;
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS messages (
    id NOT NULL UNIQUE,
    session_id INTEGER,
    position INTEGER NOT NULL,
    client_message_id TEXT,
    operation_id TEXT,
    payload TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS messages_session ON messages (session_id, position);
  CREATE INDEX IF NOT EXISTS messages_position ON messages (position);
  CREATE TABLE IF NOT EXISTS dropped_messages (
    id NOT NULL,
    session_id INTEGER,
    position INTEGER NOT NULL,
    client_message_id TEXT,
    operation_id TEXT,
    payload TEXT NOT NULL,
    dropped_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS dropped_messages_at ON dropped_messages (dropped_at);
  CREATE TABLE IF NOT EXISTS dropped_chats (
    session_id INTEGER NOT NULL,
    payload TEXT NOT NULL,
    dropped_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS dropped_chats_at ON dropped_chats (dropped_at);
`;
const MAX_ID = Number.MAX_SAFE_INTEGER;
const DROPPED_KEPT_MS = 7 * 24 * 60 * 60 * 1000;
const BUSY_WAIT_MS = 2000;

async function withDatabase(projectPath, work, { create = false } = {}) {
  const file = dbFile(projectPath);
  if (create) await fs.mkdir(path.dirname(file), { recursive: true });
  else
    try {
      await fs.access(file);
    } catch {
      return work(null);
    }
  return open(file, work);
}

function withDatabaseSync(projectPath, work) {
  const file = dbFile(projectPath);
  if (!fsSync.existsSync(file)) return work(null);
  return open(file, work);
}

function open(file, work) {
  const db = new (database().DatabaseSync)(file, { timeout: BUSY_WAIT_MS });
  try {
    db.exec(SCHEMA);
    return work(db);
  } finally {
    db.close();
  }
}

function readRows(projectPath, { except = NONE } = {}) {
  return withDatabase(projectPath, (db) =>
    db
      ? (except.size
          ? db
              .prepare(
                "SELECT session_id, position, payload FROM messages WHERE session_id IS NULL OR session_id NOT IN (SELECT value FROM json_each(?)) ORDER BY position, id",
              )
              .all(chatList(except))
          : db.prepare("SELECT session_id, position, payload FROM messages ORDER BY position, id").all()
        ).map((row) => ({ message: JSON.parse(row.payload), position: row.position, chat: row.session_id }))
      : null,
  );
}

/** The highest message or Chat id `chats.db` holds, kept or dropped, or null without a `chats.db`. */
function storedTop(projectPath) {
  return withDatabase(projectPath, (db) =>
    db
      ? Math.floor(
          db
            .prepare(
              `SELECT MAX(COALESCE((SELECT MAX(id) FROM messages WHERE id <= ${MAX_ID}), 0), COALESCE((SELECT MAX(session_id) FROM messages), 0),
                COALESCE((SELECT MAX(id) FROM dropped_messages WHERE id <= ${MAX_ID}), 0), COALESCE((SELECT MAX(session_id) FROM dropped_messages), 0)) AS top`,
            )
            .get().top,
        )
      : null,
  );
}

function storedCounts(projectPath) {
  return withDatabase(projectPath, (db) => (db ? db.prepare("SELECT COUNT(*) AS count, COUNT(DISTINCT session_id) AS chats FROM messages").get() : null));
}

/**
 * What rows outside `live` Chats still point at: their details sidecars, the Chats a save dropped (whose subagent
 * sidecars stay), and whether any kept or dropped row belongs to a Chat no state or `dropped_chats` lists, whose subagent
 * sidecars can't be known.
 */
function retainedRefs(projectPath, live) {
  return withDatabase(projectPath, (db) => {
    if (!db) return { details: new Set(), chats: [], orphans: false };
    const chats = chatList(live);
    const details = db
      .prepare(
        `SELECT json_extract(payload, '$.detailFile') AS name FROM messages WHERE session_id IS NOT NULL AND session_id NOT IN (SELECT value FROM json_each(?))
          UNION SELECT json_extract(payload, '$.detailFile') FROM dropped_messages`,
      )
      .all(chats)
      .map((row) => row.name)
      .filter((name) => typeof name === "string");
    const orphans = Boolean(
      db.prepare("SELECT 1 FROM messages WHERE session_id IS NOT NULL AND session_id NOT IN (SELECT value FROM json_each(?)) LIMIT 1").get(chats) ??
      db.prepare("SELECT 1 FROM dropped_messages WHERE session_id IS NOT NULL AND session_id NOT IN (SELECT session_id FROM dropped_chats) LIMIT 1").get(),
    );
    const dropped = db
      .prepare("SELECT payload FROM dropped_chats")
      .all()
      .map((row) => JSON.parse(row.payload));
    return { details: new Set(details), chats: dropped, orphans };
  });
}

async function readMessages(projectPath) {
  return (await readRows(projectPath))?.map((row) => row.message) ?? null;
}

const chatList = (chats) => JSON.stringify([...chats].map(Number));

function readChatRows(projectPath, chats) {
  if (!chats.size && !chats.length) return [];
  return withDatabaseSync(projectPath, (db) =>
    db
      ? db
          .prepare("SELECT session_id, position, payload FROM messages WHERE session_id IN (SELECT value FROM json_each(?)) ORDER BY position, id")
          .all(chatList(chats))
          .map((row) => ({ message: JSON.parse(row.payload), position: row.position, chat: row.session_id }))
      : [],
  );
}

/**
 * @param {string} projectPath
 * @param {number} chatId
 * @param {{ before?: number, turns?: number, limit?: number }} [options]
 */
function readChatPage(projectPath, chatId, { before, turns = 10, limit = 75 } = {}) {
  return withDatabaseSync(projectPath, (db) => {
    if (!db || typeof chatId !== "number" || Number.isNaN(chatId)) return { messages: [], hasMore: false, total: 0 };
    const total = db.prepare("SELECT COUNT(*) AS count FROM messages WHERE session_id = ?").get(chatId).count;
    const end =
      typeof before === "number" && !Number.isNaN(before)
        ? db.prepare("SELECT position, id FROM messages WHERE session_id = ? AND id = ?").get(chatId, before)
        : null;
    const beforeEnd = "position < ? OR (position = ? AND id < ?)";
    const empty = () => ({
      messages: [],
      hasMore: end
        ? Boolean(db.prepare(`SELECT 1 FROM messages WHERE session_id = ? AND (${beforeEnd}) LIMIT 1`).get(chatId, end.position, end.position, end.id))
        : total > 0,
      total,
    });
    if (!total || !(limit > 0)) return empty();
    const scan = db
      .prepare(
        `SELECT position, id, json_extract(payload, '$.role') AS role FROM messages WHERE session_id = ?${end ? ` AND (${beforeEnd})` : ""} ORDER BY position DESC, id DESC`,
      )
      .iterate(...(end ? [chatId, end.position, end.position, end.id] : [chatId]));
    let start;
    let seen = 0;
    let count = 0;
    for (const row of scan) {
      if (!(count < limit)) break;
      count++;
      start = row;
      if (row.role === "user" && ++seen >= turns) break;
    }
    if (!start) return empty();
    const hasMore = Boolean(
      db.prepare(`SELECT 1 FROM messages WHERE session_id = ? AND (${beforeEnd}) LIMIT 1`).get(chatId, start.position, start.position, start.id),
    );
    const rows = db
      .prepare(
        `SELECT payload FROM messages WHERE session_id = ? AND (position > ? OR (position = ? AND id >= ?))${end ? ` AND (${beforeEnd})` : ""} ORDER BY position, id`,
      )
      .all(
        ...(end ? [chatId, start.position, start.position, start.id, end.position, end.position, end.id] : [chatId, start.position, start.position, start.id]),
      );
    return { messages: rows.map((row) => JSON.parse(row.payload)), hasMore, total };
  });
}

function readChatBodies(projectPath, chats) {
  if (!chats.size && !chats.length) return [];
  return withDatabaseSync(projectPath, (db) =>
    db
      ? db
          .prepare(
            "SELECT id, session_id, position, json_extract(payload, '$.role') AS role, json_extract(payload, '$.body') AS body FROM messages WHERE session_id IN (SELECT value FROM json_each(?)) ORDER BY position, id",
          )
          .all(chatList(chats))
          .map((row) => ({
            message: { id: row.id, session_id: row.session_id, role: row.role, body: row.body ?? "" },
            position: row.position,
            chat: row.session_id,
          }))
      : [],
  );
}

function readChatPreviews(projectPath, chats) {
  if (!chats.size && !chats.length) return [];
  return withDatabaseSync(projectPath, (db) =>
    db
      ? db
          .prepare(
            "SELECT session_id, substr(json_extract(payload, '$.body'), 1, 240) AS body FROM messages WHERE id IN (SELECT (SELECT id FROM messages WHERE session_id = value AND json_extract(payload, '$.role') = 'assistant' ORDER BY position DESC, id DESC LIMIT 1) FROM json_each(?))",
          )
          .all(chatList(chats))
          .map((row) => ({
            session_id: row.session_id,
            role: "assistant",
            body: (row.body ?? "").slice(0, 240),
          }))
      : [],
  );
}

function readChatMarks(projectPath, chats) {
  if (!chats.size && !chats.length) return [];
  return withDatabaseSync(projectPath, (db) =>
    db
      ? db
          .prepare(
            "SELECT id, session_id, position, client_message_id, json_extract(payload, '$.role') AS role, json_extract(payload, '$.outcome') AS outcome FROM messages WHERE session_id IN (SELECT value FROM json_each(?)) ORDER BY position, id",
          )
          .all(chatList(chats))
          .map((row) => ({
            message: {
              id: row.id,
              session_id: row.session_id,
              role: row.role ?? undefined,
              outcome: row.outcome ?? undefined,
              clientMessageId: row.client_message_id ?? undefined,
            },
            position: row.position,
            chat: row.session_id,
          }))
      : [],
  );
}

function readChatRowsContaining(projectPath, chats, needles) {
  if ((!chats.size && !chats.length) || !needles.length) return [];
  return withDatabaseSync(projectPath, (db) =>
    db
      ? db
          .prepare(
            `SELECT session_id, position, payload FROM messages WHERE session_id IN (SELECT value FROM json_each(?)) AND (${needles.map(() => "instr(payload, ?) > 0").join(" OR ")}) ORDER BY position, id`,
          )
          .all(chatList(chats), ...needles)
          .map((row) => ({ message: JSON.parse(row.payload), position: row.position, chat: row.session_id }))
      : [],
  );
}

function readPositions(projectPath, ids) {
  return withDatabaseSync(projectPath, (db) =>
    db
      ? new Map(
          db
            .prepare("SELECT id, session_id, position FROM messages WHERE id IN (SELECT value FROM json_each(?))")
            .all(JSON.stringify([...ids]))
            .map((row) => [row.id, { position: row.position, chat: row.session_id }]),
        )
      : new Map(),
  );
}

const LOOKUPS = { id: "id", operationId: "operation_id", clientMessageId: "client_message_id" };
function findRow(projectPath, chats, field, value) {
  const column = LOOKUPS[field];
  if (!column) throw new Error(`Messages can't be looked up by ${field}`);
  if (!chats.size && !chats.length) return null;
  return withDatabaseSync(projectPath, (db) => {
    const row = db
      ?.prepare(
        `SELECT session_id, position, payload FROM messages WHERE ${column} = ? AND session_id IN (SELECT value FROM json_each(?)) ORDER BY position LIMIT 1`,
      )
      .get(value, chatList(chats));
    return row ? { message: JSON.parse(row.payload), position: row.position, chat: row.session_id } : null;
  });
}

function readDetailRefs(projectPath, chats) {
  if (!chats.size && !chats.length) return new Set();
  return withDatabaseSync(projectPath, (db) => {
    if (!db) return new Set();
    const rows = db
      .prepare(
        "SELECT DISTINCT json_extract(payload, '$.detailFile') AS name FROM messages WHERE session_id IN (SELECT value FROM json_each(?)) AND json_extract(payload, '$.detailFile') IS NOT NULL",
      )
      .all(chatList(chats));
    return new Set(rows.map((row) => row.name).filter((name) => typeof name === "string"));
  });
}

/**
 * @param {string} projectPath
 * @param {any[]} messages
 * @param {Map<any, { message: any, position: number, chat: any }> | null | undefined} saved
 * @param {{ durable?: boolean, keep?: ReadonlySet<any>, drop?: ReadonlySet<any>, removable?: (chat: any) => boolean, live?: ReadonlySet<number> | null, retiring?: ReadonlyMap<number, any>, now?: number, stats?: { written: number, removed: number, renumbered?: boolean }, commit?: (saved: Map<any, any>, stats: { written: number, removed: number, renumbered?: boolean }) => void }} [options]
 */
function writeMessages(
  projectPath,
  messages,
  saved,
  {
    durable = false,
    keep = NONE,
    drop = NONE,
    removable = () => true,
    live = null,
    retiring = new Map(),
    now = Date.now(),
    stats = { written: 0, removed: 0, renumbered: false },
    commit,
  } = {},
) {
  return withDatabase(
    projectPath,
    (db) => {
      db.exec(`PRAGMA synchronous = ${durable ? "FULL" : "NORMAL"}`);
      const upsert = db.prepare(
        `INSERT INTO messages (id, session_id, position, client_message_id, operation_id, payload) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET session_id = excluded.session_id, position = excluded.position,
           client_message_id = excluded.client_message_id, operation_id = excluded.operation_id, payload = excluded.payload`,
      );
      const remove = db.prepare("DELETE FROM messages WHERE id = ?");
      const removeChat = db.prepare("DELETE FROM messages WHERE session_id = ?");
      const columns = "id, session_id, position, client_message_id, operation_id, payload";
      const trash = db.prepare(`INSERT INTO dropped_messages (${columns}, dropped_at) SELECT ${columns}, ? FROM messages WHERE id = ?`);
      const trashChat = db.prepare(`INSERT INTO dropped_messages (${columns}, dropped_at) SELECT ${columns}, ? FROM messages WHERE session_id = ?`);
      const retired = (chat) => live !== null && chat !== null && chat !== undefined && !live.has(Number(chat));
      stats.written = 0;
      stats.removed = 0;
      stats.renumbered = false;
      const writes = [];
      const removals = [];
      /** @type {Map<any, any> | null} */
      let renumbered = null;
      db.exec("BEGIN");
      try {
        const known =
          saved ??
          new Map(
            db
              .prepare("SELECT id, session_id, position FROM messages")
              .all()
              .map((row) => [row.id, { message: undefined, position: row.position, chat: row.session_id }]),
          );
        const unknown = saved ? messages.filter((message) => !saved.has(message.id)).map((message) => message.id) : [];
        const found = unknown.length
          ? new Map(
              db
                .prepare("SELECT id, session_id, position FROM messages WHERE id IN (SELECT value FROM json_each(?))")
                .all(JSON.stringify(unknown))
                .map((row) => [row.id, { message: undefined, position: row.position, chat: row.session_id }]),
            )
          : null;
        const lookup = (id) => known.get(id) ?? found?.get(id);
        let top = db.prepare("SELECT MAX(position) AS top FROM messages").get()?.top ?? -1;
        let previous = -Infinity;
        const ids = new Set();
        for (const message of messages) {
          const last = lookup(message.id);
          const position = last && last.position > previous ? last.position : ++top;
          previous = position;
          ids.add(message.id);
          if (!last || last.message !== message || last.position !== position) {
            upsert.run(message.id, message.session_id ?? null, position, message.clientMessageId ?? null, message.operationId ?? null, JSON.stringify(message));
            stats.written++;
          }
          writes.push([message.id, { message, position, chat: message.session_id ?? null }]);
        }
        const trashed = new Set();
        for (const [id, row] of known)
          if (!ids.has(id) && !keep.has(row.chat) && removable(row.chat)) {
            if (retired(row.chat) && trash.run(now, id).changes) trashed.add(Number(row.chat));
            remove.run(id);
            removals.push(id);
            stats.removed++;
          }
        for (const chat of drop) {
          if (!removable(chat)) continue;
          if (live !== null && trashChat.run(now, chat).changes) trashed.add(Number(chat));
          stats.removed += Number(removeChat.run(chat).changes);
        }
        const keepChat = db.prepare("INSERT INTO dropped_chats (session_id, payload, dropped_at) VALUES (?, ?, ?)");
        for (const chat of trashed) if (retiring.has(chat)) keepChat.run(chat, JSON.stringify(retiring.get(chat)), now);
        if (live !== null) {
          db.prepare("DELETE FROM dropped_messages WHERE dropped_at < ?").run(now - DROPPED_KEPT_MS);
          db.prepare("DELETE FROM dropped_chats WHERE dropped_at < ?").run(now - DROPPED_KEPT_MS);
        }
        const { last, count } = db.prepare("SELECT MAX(position) AS last, COUNT(*) AS count FROM messages").get();
        if (count && last !== count - 1) {
          db.exec(`WITH ranked AS (SELECT id, ROW_NUMBER() OVER (ORDER BY position, id) - 1 AS rank FROM messages)
            UPDATE messages SET position = ranked.rank FROM ranked WHERE messages.id = ranked.id AND messages.position != ranked.rank`);
          renumbered = new Map(
            db
              .prepare("SELECT id, position FROM messages")
              .all()
              .map((row) => [row.id, row.position]),
          );
        }
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      const next = saved ?? new Map();
      for (const id of removals) next.delete(id);
      for (const [id, row] of writes) next.set(id, row);
      if (renumbered) {
        stats.renumbered = true;
        for (const [id, row] of next) if (renumbered.has(id)) next.set(id, { ...row, position: renumbered.get(id) });
      }
      commit?.(next, stats);
      return next;
    },
    { create: true },
  );
}

module.exports = {
  MESSAGES_MARKER,
  isMarker,
  dbFile,
  readRows,
  storedTop,
  storedCounts,
  retainedRefs,
  readMessages,
  readChatRows,
  readChatPage,
  readChatBodies,
  readChatPreviews,
  readChatRowsContaining,
  readChatMarks,
  readPositions,
  findRow,
  readDetailRefs,
  writeMessages,
  database,
};
