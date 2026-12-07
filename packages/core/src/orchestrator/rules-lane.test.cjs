const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createGit } = require("../git/client.cjs");
const { createValidations } = require("../validation.cjs");
const { createRulesLane } = require("./rules-lane.cjs");

async function repository() {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "rules-lane-")));
  execFileSync("git", ["init", "-q", dir]);
  await fs.writeFile(path.join(dir, "work.txt"), "start");
  execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "add", "."]);
  execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "start"]);
  return dir;
}

function setup(dir, { checks, projectCommands = [] }) {
  let task = { id: "t1", checks, fixRounds: 0, remoteTaskId: null };
  const sent = [];
  const blocked = [];
  const notes = [];
  const lane = createRulesLane({
    store: { updateTask: (_id, change) => (task = { ...task, ...change(task) }) },
    taskFor: () => task,
    messageTask: async (taskId, text) => sent.push({ taskId, text }),
    block: async (chatId, reason) => blocked.push({ chatId, reason }),
  });
  const chats = {
    notes: new Map(),
    addNote: async (chatId, note) => notes.push({ chatId, ...note }),
    states: { update: async (_scope, change) => ({ state: change({ messages: [] }), changed: false }) },
    broadcast() {},
  };
  const validations = createValidations({
    directory: `${dir}-data`,
    settings: () => ({ getValidation: async () => ({ afterTask: true, commands: projectCommands }) }),
    states: { executionContext: async () => ({ cwd: dir }) },
    chats,
    git: createGit().read,
    taskCommands: async (chatId) => lane.commands(chatId),
  });
  const turn = async (chatId) => lane.finished(chatId, await (await validations.start(chatId, { trigger: "task" })).done);
  return { lane, turn, sent, blocked, task: () => task };
}

test("a task's rule checks run after its turn without Project commands; a failure sends one fix round, then Needs you", async (t) => {
  const dir = await repository();
  t.after(() => Promise.all([dir, `${dir}-data`].map((folder) => fs.rm(folder, { recursive: true, force: true }))));
  const chatId = `${dir}#1`;
  const { lane, turn, sent, blocked, task } = setup(dir, {
    checks: [
      { kind: "rule", text: "test -f done.txt", expect: "the file exists" },
      { kind: "look", text: "The card reads well", expect: "" },
    ],
  });
  assert.deepEqual(lane.commands(chatId), [{ name: "Check: test", command: "test -f done.txt", cwd: "" }], "looks are not commands");

  await turn(chatId);
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /^Angelo checked your work and it isn't done yet\./);
  assert.match(sent[0].text, /`test -f done\.txt` exit 1\./);
  assert.match(sent[0].text, /don't change the checks, tests/);
  assert.equal(task().fixRounds, 1);
  assert.equal(blocked.length, 0);

  await turn(chatId);
  assert.equal(sent.length, 1, "only one fix round");
  assert.deepEqual(blocked, [{ chatId, reason: "A check still fails after a fix round. The output is in the Chat." }]);

  await fs.writeFile(path.join(dir, "done.txt"), "ok");
  await turn(chatId);
  assert.equal(sent.length, 1);
  assert.equal(blocked.length, 1, "a passing run asks nothing");
});

test("a task without rule checks, or a remote one, adds no commands", async () => {
  const looks = createRulesLane({ store: {}, taskFor: () => ({ checks: [{ kind: "look", text: "x", expect: "" }] }), messageTask: null, block: null });
  assert.deepEqual(looks.commands("p#1"), []);
  const remote = createRulesLane({
    store: {},
    taskFor: () => ({ remoteTaskId: "r", checks: [{ kind: "rule", text: "true", expect: "" }] }),
    messageTask: null,
    block: null,
  });
  assert.deepEqual(remote.commands("p#1"), []);
  const none = createRulesLane({ store: {}, taskFor: () => null, messageTask: null, block: null });
  assert.deepEqual(none.commands("p#1"), []);
  await none.finished("p#1", { status: "failed", results: [] });
});
