const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { readMessages, readChatRows, readChatPage, writeMessages, dbFile } = require("./chat-db.cjs");
const { chatPage } = require("./chat-pages.cjs");

const message = (id) => ({ id, session_id: 1, role: "user", body: `ask ${id}`, context: null });

/** Another process (the desktop app, an agent's tools) holding chats.db's write lock for holdMs. */
function holdLock(file, holdMs) {
  const script = `
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(${JSON.stringify(file)});
    db.exec("BEGIN EXCLUSIVE");
    process.stdout.write("locked");
    setTimeout(() => { db.exec("COMMIT"); db.close(); }, ${holdMs});
  `;
  const child = spawn(process.execPath, ["--no-warnings", "-e", script], { stdio: ["ignore", "pipe", "inherit"] });
  const exited = new Promise((resolve) => child.on("exit", resolve));
  const locked = new Promise((resolve, reject) => {
    child.stdout.once("data", resolve);
    child.once("exit", (code) => reject(new Error(`lock holder exited with ${code}`)));
  });
  return { locked, exited };
}

test("bounded Chat pages are byte-identical to pages from the full row read", async (t) => {
  const projectPath = await fs.mkdtemp(path.join(os.tmpdir(), "milagre-chat-db-page-"));
  t.after(() => fs.rm(projectPath, { recursive: true, force: true }));
  const transcript = [];
  for (let turn = 0; turn < 8; turn++) {
    transcript.push({ id: transcript.length + 1, session_id: 1, role: "user", body: `question ${turn}`, context: null });
    transcript.push({ id: transcript.length + 1, session_id: 2, role: "user", body: `other ${turn}`, context: null });
    transcript.push({
      id: transcript.length + 1,
      session_id: 1,
      role: "assistant",
      body: `answer ${turn}`,
      context: null,
      steps: [
        { id: `think-${turn}`, kind: "thinking", title: "Thought", detail: `reasoning ${turn}` },
        { id: `tool-${turn}`, kind: "shell", title: `Ran command ${turn}`, input: `command ${turn}`, detail: `output ${turn}` },
      ],
    });
  }
  await writeMessages(projectPath, transcript, null);
  const all = readChatRows(projectPath, [1]).map((row) => row.message);
  for (const turns of [1, 3, 20]) {
    for (const before of [undefined, all[4].id, all[0].id, 999]) {
      for (const limit of [75, 3, 0]) {
        const expected = chatPage(all, 1, { turns, before, limit });
        const actual = readChatPage(projectPath, 1, { turns, before, limit });
        assert.equal(JSON.stringify(actual), JSON.stringify(expected), JSON.stringify({ turns, before, limit }));
      }
    }
  }
  const other = readChatRows(projectPath, [2]).map((row) => row.message);
  assert.equal(JSON.stringify(readChatPage(projectPath, 2, { turns: 3 })), JSON.stringify(chatPage(other, 2, { turns: 3 })));
  assert.deepEqual(readChatPage(projectPath, 99, { turns: 3 }), { messages: [], hasMore: false, total: 0 });
});

test("a save and a read wait out another process's brief lock on chats.db instead of failing as locked", async (t) => {
  const projectPath = await fs.mkdtemp(path.join(os.tmpdir(), "milagre-chat-db-"));
  t.after(() => fs.rm(projectPath, { recursive: true, force: true }));
  await writeMessages(projectPath, [message(1)], null);

  const holder = holdLock(dbFile(projectPath), 300);
  t.after(() => holder.exited);
  await holder.locked;
  await writeMessages(projectPath, [message(1), message(2)], null);
  assert.deepEqual(
    (await readMessages(projectPath)).map((row) => row.id),
    [1, 2],
  );
});
