const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { readMessages, writeMessages, dbFile } = require("./chat-db.cjs");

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
