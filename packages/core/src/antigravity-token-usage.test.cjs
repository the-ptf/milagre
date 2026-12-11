const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { database } = require("./chat-db.cjs");
const { antigravityModel, readAntigravityCalls } = require("./antigravity-token-usage.cjs");
const { createTokenUsageScan } = require("./token-usage-scan.cjs");

const AT = Date.parse("2026-10-30T11:00:00Z");

function varint(value) {
  const bytes = [];
  while (value > 127) {
    bytes.push((value % 128) | 128);
    value = Math.floor(value / 128);
  }
  bytes.push(value);
  return bytes;
}

function message(entries) {
  const bytes = [];
  for (const [field, value] of entries) {
    if (typeof value === "number") bytes.push(...varint(field * 8), ...varint(value));
    else {
      const body = typeof value === "string" ? [...Buffer.from(value)] : [...value];
      bytes.push(...varint(field * 8 + 2), ...varint(body.length), ...body);
    }
  }
  return Uint8Array.from(bytes);
}

const time = (ms) => message([[1, Math.floor(ms / 1000)]]);
const usage = ({ model, input, output, cacheRead = 0, thinking = 0, id }) =>
  message([[1, model], [2, input], [3, output], [5, cacheRead], [9, thinking], ...(id ? [[11, id]] : [])]);

function session(dir, id, { generations = [], steps = [], cwd }) {
  fs.mkdirSync(dir, { recursive: true });
  const { DatabaseSync } = database();
  const db = new DatabaseSync(path.join(dir, `${id}.db`));
  db.exec(
    "CREATE TABLE IF NOT EXISTS gen_metadata (idx INTEGER PRIMARY KEY, data BLOB); CREATE TABLE IF NOT EXISTS steps (idx INTEGER PRIMARY KEY, step_payload BLOB, metadata BLOB)",
  );
  for (const [idx, data] of generations) db.prepare("INSERT OR REPLACE INTO gen_metadata (idx, data) VALUES (?, ?)").run(idx, data);
  for (const [idx, data] of steps) db.prepare("INSERT OR REPLACE INTO steps (idx, metadata) VALUES (?, ?)").run(idx, data);
  db.close();
  if (cwd) fs.writeFileSync(path.join(dir, `${id}.meta`), JSON.stringify({ cwd }));
}

// The counts of a real agy turn (T3 Code's fixture): input leaves out cache reads, output includes thinking.
const proTurn = usage({ model: 1036, input: 2181, output: 23, cacheRead: 12119, thinking: 19, id: "msg-1" });
const generation = message([
  [
    1,
    message([
      [3, 1036],
      [4, proTurn],
      [9, message([[4, time(AT)]])],
      [19, "Gemini 3.1 Pro (High)"],
    ]),
  ],
]);
const step = (at, counts, name) => message([[1, time(at)], [9, counts], ...(name ? [[24, message([[12, name]])]] : [])]);

test("Antigravity usage comes from its session databases, one row per model, each request once", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "antigravity-usage-"));
  const conversations = path.join(dir, "profile", "antigravity-acp", "conversations");
  session(conversations, "session-1", {
    cwd: "/repo",
    generations: [[0, generation]],
    steps: [
      [0, step(AT, proTurn, "Gemini 3.1 Pro (High)")],
      [1, step(AT + 60_000, usage({ model: 1018, input: 100, output: 10, id: "msg-2" }))],
    ],
  });
  fs.writeFileSync(path.join(conversations, "notes.txt"), "not a session");
  const scan = createTokenUsageScan({
    cacheFile: path.join(dir, "cache.json"),
    roots: async () => [{ provider: "antigravity", dir: conversations, milagre: true }],
  });
  assert.equal(await scan.scan(), true);
  const rows = scan.rows().sort((a, b) => a.model.localeCompare(b.model));
  assert.deepEqual(
    rows.map(({ provider, model, session: id, cwd, milagre, input, cacheRead, output, reasoning, requests, hour }) => ({
      provider,
      model,
      id,
      cwd,
      milagre,
      input,
      cacheRead,
      output,
      reasoning,
      requests,
      hour,
    })),
    [
      {
        provider: "antigravity",
        model: "gemini-3-flash-preview",
        id: "session-1",
        cwd: "/repo",
        milagre: true,
        input: 100,
        cacheRead: 0,
        output: 10,
        reasoning: 0,
        requests: 1,
        hour: Math.floor(AT / 3_600_000),
      },
      {
        provider: "antigravity",
        model: "gemini-3.1-pro",
        id: "session-1",
        cwd: "/repo",
        milagre: true,
        input: 2181,
        cacheRead: 12119,
        output: 23,
        reasoning: 19,
        requests: 1,
        hour: Math.floor(AT / 3_600_000),
      },
    ],
  );

  assert.equal(await scan.scan(), false);
  session(conversations, "session-1", { steps: [[2, step(AT + 120_000, usage({ model: 1036, input: 50, output: 5, id: "msg-3" }), "Gemini 3.1 Pro (Low)")]] });
  assert.equal(await scan.scan(), true);
  const pro = scan.rows().find((row) => row.model === "gemini-3.1-pro");
  assert.equal(pro.requests, 2);
  assert.equal(pro.input, 2231);
  await scan.idle();

  const reopened = createTokenUsageScan({
    cacheFile: path.join(dir, "cache.json"),
    roots: async () => [{ provider: "antigravity", dir: conversations, milagre: true }],
  });
  assert.equal(await reopened.scan(), false);
  assert.equal(reopened.rows().length, 2);
});

test("An Antigravity session that can't be read yet is read again on the next scan", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "antigravity-usage-"));
  session(dir, "session-1", { steps: [[0, step(AT, usage({ model: 1036, input: 40, output: 4 }))]] });
  const file = path.join(dir, "session-1.db");
  const { DatabaseSync } = database();
  const writer = new DatabaseSync(file);
  writer.exec("BEGIN EXCLUSIVE");
  t.after(() => writer.isOpen && writer.close());
  t.mock.method(console, "warn", () => {});
  const scan = createTokenUsageScan({ cacheFile: path.join(dir, "cache.json"), roots: async () => [{ provider: "antigravity", dir, milagre: true }] });
  await scan.scan();
  assert.deepEqual(scan.rows(), []);
  writer.exec("COMMIT");
  writer.close();
  assert.equal(await scan.scan(), true);
  assert.equal(scan.rows()[0]?.input, 40);
});

test("An Antigravity session's folder follows its sidecar, also when the sidecar couldn't be read at first", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "antigravity-usage-"));
  session(dir, "session-1", { steps: [[0, step(AT, usage({ model: 1036, input: 40, output: 4 }))]] });
  const meta = path.join(dir, "session-1.meta");
  fs.mkdirSync(meta);
  t.mock.method(console, "warn", () => {});
  const scan = createTokenUsageScan({ cacheFile: path.join(dir, "cache.json"), roots: async () => [{ provider: "antigravity", dir, milagre: true }] });
  await scan.scan();
  assert.deepEqual(scan.rows(), []);
  fs.rmdirSync(meta);
  fs.writeFileSync(meta, JSON.stringify({ cwd: "/first" }));
  assert.equal(await scan.scan(), true);
  assert.equal(scan.rows()[0]?.cwd, "/first");
  fs.writeFileSync(meta, JSON.stringify({ cwd: "/second/project" }));
  assert.equal(await scan.scan(), true);
  assert.equal(scan.rows()[0]?.cwd, "/second/project");
});

test("agy 1.3.0 stores each request three times without ids: in its generation, its attempt list and its step", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "antigravity-usage-"));
  const counts = usage({ model: 1036, input: 16026, output: 32, thinking: 30 });
  const turn = message([
    [
      1,
      message([
        [3, 1036],
        [4, counts],
        [17, message([[2, counts]])],
        [9, message([[4, time(AT)]])],
      ]),
    ],
  ]);
  session(dir, "session-1", {
    generations: [
      [0, turn],
      [2, turn],
    ],
    steps: [
      [1, step(AT, counts)],
      [3, step(AT, counts)],
    ],
  });
  const calls = readAntigravityCalls(path.join(dir, "session-1.db"));
  assert.equal(calls.length, 2);
  assert.deepEqual(
    calls.map(({ model, input, output, reasoning }) => ({ model, input, output, reasoning })),
    Array.from({ length: 2 }, () => ({ model: "gemini-3.1-pro", input: 16026, output: 32, reasoning: 30 })),
  );
});

test("Antigravity's effort and routing variants price as their base model", () => {
  assert.equal(antigravityModel("gemini-3.1-pro-high"), "gemini-3.1-pro");
  assert.equal(antigravityModel("gemini-3-flash-agent"), "gemini-3.5-flash");
  assert.equal(antigravityModel("gemini-pro-orchestrator"), "gemini-4-carbon");
  assert.equal(antigravityModel("claude-sonnet-4-6"), "claude-sonnet-4-6");
});
