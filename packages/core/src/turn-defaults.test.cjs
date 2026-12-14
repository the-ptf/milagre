const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createTurnDefaults } = require("./turn-defaults.cjs");

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "milagre-turn-defaults-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "turn-defaults.json");
  return { dir, file, defaults: createTurnDefaults({ file }) };
}

test("resolving replayed options never changes remembered choices", (t) => {
  const { file, defaults } = fixture(t);
  assert.deepEqual(defaults.resolve({}), { replies: "concise" });
  defaults.resolve({ replies: "normal" });
  assert.equal(fs.existsSync(file), false);
  defaults.remember({ replies: "normal" });
  const saved = fs.readFileSync(file, "utf8");
  assert.deepEqual(defaults.resolve({ replies: "concise" }), { replies: "concise" });
  assert.deepEqual(defaults.resolve({}), { replies: "normal" });
  assert.equal(fs.readFileSync(file, "utf8"), saved);
});

test("a file saved with the old TLDR choice reads as the reply style alone", (t) => {
  const { file } = fixture(t);
  fs.writeFileSync(file, JSON.stringify({ replies: "normal", tldrEnabled: false }));
  assert.deepEqual(createTurnDefaults({ file }).read(), { replies: "normal" });
});

test("remember saves only valid explicit choices, preserves omitted fields and survives restart", (t) => {
  const { file, defaults } = fixture(t);
  defaults.remember({ replies: "normal" });
  defaults.remember({ replies: "invalid" });
  assert.deepEqual(defaults.read(), { replies: "normal" });
  defaults.remember({});
  assert.deepEqual(defaults.read(), { replies: "normal" }, "an omitted choice keeps the saved one");
  defaults.remember({ replies: "concise" });
  assert.deepEqual(createTurnDefaults({ file }).read(), { replies: "concise" });
  const write = t.mock.method(fs, "writeFileSync", () => {});
  defaults.remember({ replies: "concise" });
  assert.equal(write.mock.calls.length, 0, "unchanged choices need no write");
});

test("defaults are read once and corrupt files fall back to desktop defaults", (t) => {
  const { file, defaults } = fixture(t);
  fs.writeFileSync(file, "broken JSON");
  assert.deepEqual(defaults.read(), { replies: "concise" });
  const read = t.mock.method(fs, "readFileSync", () => assert.fail("cached choices need no read"));
  defaults.resolve({});
  defaults.remember({ replies: "normal" });
  assert.deepEqual(defaults.resolve({}), { replies: "normal" });
  assert.equal(read.mock.calls.length, 0);
});

test("a failed atomic save warns, removes its temporary file and keeps the choice in memory", (t) => {
  const { dir, file, defaults } = fixture(t);
  defaults.remember({ replies: "normal" });
  const saved = fs.readFileSync(file, "utf8");
  const warning = t.mock.method(console, "warn", () => {});
  t.mock.method(fs, "renameSync", () => {
    throw new Error("disk unavailable");
  });
  assert.doesNotThrow(() => defaults.remember({ replies: "concise" }));
  assert.deepEqual(defaults.resolve({}), { replies: "concise" });
  assert.equal(fs.readFileSync(file, "utf8"), saved);
  assert.deepEqual(fs.readdirSync(dir), ["turn-defaults.json"]);
  assert.match(warning.mock.calls[0].arguments.join(" "), /disk unavailable/);
});
