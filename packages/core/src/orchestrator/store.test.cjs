const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createOrchestratorStore } = require("./store.cjs");

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "milagre-orchestrator-store-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("a damaged file is kept aside as orchestrator.json.corrupt-<time> before the next write", (t) => {
  const dir = folder(t);
  const file = path.join(dir, "orchestrator.json");
  fs.writeFileSync(file, '{"tasks": [');
  const store = createOrchestratorStore({ file });
  assert.deepEqual(store.read().tasks, []);
  store.update((state) => ({ ...state, memory: state.memory }));
  const aside = fs.readdirSync(dir).filter((name) => name.startsWith("orchestrator.json.corrupt-"));
  assert.equal(aside.length, 1);
  assert.equal(fs.readFileSync(path.join(dir, aside[0]), "utf8"), '{"tasks": [');
  store.update((state) => state);
  assert.equal(fs.readdirSync(dir).filter((name) => name.startsWith("orchestrator.json.corrupt-")).length, 1, "a good file is never moved aside");
});
