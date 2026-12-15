const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createOrchestratorStore } = require("./store.cjs");
const { createTaskReports } = require("./task-reports.cjs");

const CHAT = "/p/rdfood#7";

function setup(t, task = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "milagre-task-reports-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createOrchestratorStore({ file: path.join(dir, "orchestrator.json") });
  store.update((current) => ({
    ...current,
    tasks: [{ id: "t1", prompt: "Merge the approved PR", title: "Merge the approved PR", state: "started", projectPath: "/p/rdfood", sessionId: 7, ...task }],
  }));
  const asked = store.addMessage({ role: "user", text: "merge the approved one too", taskId: "t1", call: "call-1" });
  store.addMessage({ role: "bot", text: "I'll merge it and tell you in the chat when it's done.", answers: asked.id });
  const said = [];
  const reports = createTaskReports({
    store,
    chatKeyOf: (entry) => (entry.projectPath && entry.sessionId != null ? `${entry.projectPath}#${entry.sessionId}` : null),
    say: (message) => said.push(store.addMessage(message)),
  });
  return { store, reports, asked, said };
}

const turn = (reports, end, text = "") => {
  reports.observe(CHAT, { type: "turn-started" });
  if (text) reports.observe(CHAT, { type: "text-delta", text, startsMessage: true });
  reports.observe(CHAT, end);
};

test("a task that finishes reports what its agent said as a new reply to the owner's request, once", (t) => {
  const { reports, asked, said } = setup(t);
  turn(reports, { type: "turn-completed" }, "Merged [#1642](https://github.com/the-ptf/milagre/pull/1642) with a squash.");
  assert.deepEqual(
    said.map((message) => [message.text, message.answers, message.taskId, message.report]),
    [["Merge the approved PR finished: Merged #1642 with a squash.", asked.id, "t1", true]],
  );
  turn(reports, { type: "turn-completed" }, "Also rebased the branch.");
  assert.equal(said.length, 1, "the owner's own turns in the task's Chat and fix rounds don't post again");
});

test("a task whose turn fails reports the failure, and a usage limit, which moves the task, reports nothing", (t) => {
  const { reports, said } = setup(t);
  turn(reports, { type: "turn-failed", message: "Codex usage limit reached", limit: { provider: "codex" } });
  assert.equal(said.length, 0);
  turn(reports, { type: "turn-failed", message: "gh: authentication required" });
  assert.deepEqual(
    said.map((message) => message.text),
    ["Merge the approved PR stopped: gh: authentication required. Open its Chat to see what happened."],
  );
});

test("a task running on another computer, or with no request from the owner, reports nothing here", (t) => {
  const remote = setup(t, { remoteTaskId: "t1" });
  turn(remote.reports, { type: "turn-completed" }, "Done.");
  assert.equal(remote.said.length, 0);

  const placed = setup(t);
  placed.store.update((current) => ({ ...current, messages: [] }));
  turn(placed.reports, { type: "turn-completed" }, "Done.");
  assert.equal(placed.said.length, 0);
});

test("a task's work that goes on in the background reports when the last of it ends, not when its turn does", (t) => {
  const { reports, said } = setup(t);
  reports.observe(CHAT, { type: "turn-started" });
  reports.observe(CHAT, { type: "subagent-update", agent: { id: "a1", background: true, status: "running" } });
  reports.observe(CHAT, { type: "text-delta", text: "Waiting for CI.", startsMessage: true });
  reports.observe(CHAT, { type: "turn-completed" });
  assert.equal(said.length, 0);
  reports.observe(CHAT, { type: "subagent-update", agent: { id: "a1", background: true, status: "completed" } });
  assert.deepEqual(
    said.map((message) => message.text),
    ["Merge the approved PR finished: Waiting for CI."],
  );
});

test("a report is the agent's first paragraph as plain text, since the thread doesn't render markdown", (t) => {
  const { reports, said } = setup(t);
  const body = "**Done.** I appended `hello` to notes.txt and committed it.\n\n**Check:** passed.\n\n```\n266d60b Append hello\n```";
  turn(reports, { type: "turn-completed" }, body);
  assert.deepEqual(
    said.map((message) => message.text),
    ["Merge the approved PR finished: Done. I appended hello to notes.txt and committed it."],
  );
});

test("a follow-up a provider queued behind the running turn gets its own report, not the running request's", (t) => {
  const { store, reports, asked, said } = setup(t);
  reports.observe(CHAT, { type: "message-sent" });
  reports.observe(CHAT, { type: "turn-started" });
  const followUp = store.addMessage({ role: "user", text: "and rebase it first", taskId: "t1" });
  reports.observe(CHAT, { type: "text-delta", text: "Merged #1642.", startsMessage: true });
  reports.observe(CHAT, { type: "turn-completed" });
  reports.observe(CHAT, { type: "message-sent" });
  reports.observe(CHAT, { type: "turn-started" });
  reports.observe(CHAT, { type: "text-delta", text: "Rebased onto main.", startsMessage: true });
  reports.observe(CHAT, { type: "turn-completed" });
  assert.deepEqual(
    said.map((message) => [message.answers, message.text]),
    [
      [asked.id, "Merge the approved PR finished: Merged #1642."],
      [followUp.id, "Merge the approved PR finished: Rebased onto main."],
    ],
  );
});

test("background work that fails after the turn ended reports the failure, not the turn's last words", (t) => {
  const { reports, said } = setup(t);
  reports.observe(CHAT, { type: "message-sent" });
  reports.observe(CHAT, { type: "turn-started" });
  reports.observe(CHAT, { type: "subagent-update", agent: { id: "a1", title: "CI watcher", background: true, status: "running" } });
  reports.observe(CHAT, { type: "text-delta", text: "Waiting for CI.", startsMessage: true });
  reports.observe(CHAT, { type: "turn-completed" });
  reports.observe(CHAT, { type: "subagent-update", agent: { id: "a1", title: "CI watcher", background: true, status: "failed" } });
  assert.deepEqual(
    said.map((message) => message.text),
    ["Merge the approved PR stopped: CI watcher failed. Open its Chat to see what happened."],
  );
});

test("a turn whose background work outlives it keeps its report when the next request starts before that work ends", (t) => {
  const { store, reports, asked, said } = setup(t);
  reports.observe(CHAT, { type: "message-sent" });
  reports.observe(CHAT, { type: "turn-started" });
  reports.observe(CHAT, { type: "subagent-update", agent: { id: "a1", title: "CI watcher", background: true, status: "running" } });
  reports.observe(CHAT, { type: "text-delta", text: "Waiting for CI.", startsMessage: true });
  reports.observe(CHAT, { type: "turn-completed" });
  const followUp = store.addMessage({ role: "user", text: "and post the link", taskId: "t1" });
  reports.observe(CHAT, { type: "message-sent" });
  reports.observe(CHAT, { type: "turn-started" });
  reports.observe(CHAT, { type: "text-delta", text: "Posted it.", startsMessage: true });
  reports.observe(CHAT, { type: "turn-completed" });
  assert.equal(said.length, 0, "the first turn's background work still runs");
  reports.observe(CHAT, { type: "subagent-update", agent: { id: "a1", title: "CI watcher", background: true, status: "completed" } });
  assert.deepEqual(
    said.map((message) => [message.answers, message.text]),
    [
      [asked.id, "Merge the approved PR finished: Waiting for CI."],
      [followUp.id, "Merge the approved PR finished: Posted it."],
    ],
  );
});

for (const outcome of ["completed", "failed"])
  test(`a request that fails reports at once, while an earlier turn's report waits for its background work, which ${outcome}`, (t) => {
    const { store, reports, asked, said } = setup(t);
    const watcher = (status) => ({ type: "subagent-update", agent: { id: "a1", title: "CI watcher", background: true, status } });
    reports.observe(CHAT, { type: "message-sent" });
    reports.observe(CHAT, { type: "turn-started" });
    reports.observe(CHAT, watcher("running"));
    reports.observe(CHAT, { type: "text-delta", text: "Waiting for CI.", startsMessage: true });
    reports.observe(CHAT, { type: "turn-completed" });
    const followUp = store.addMessage({ role: "user", text: "and post the link", taskId: "t1" });
    reports.observe(CHAT, { type: "message-sent" });
    reports.observe(CHAT, { type: "turn-started" });
    reports.observe(CHAT, { type: "turn-failed", message: "Overloaded" });
    const told = () => said.map((message) => [message.answers, message.text]);
    const stopped = [followUp.id, "Merge the approved PR stopped: Overloaded. Open its Chat to see what happened."];
    assert.deepEqual(told(), [stopped]);
    reports.observe(CHAT, watcher("running"));
    assert.deepEqual(told(), [stopped]);
    reports.observe(CHAT, watcher(outcome));
    const first =
      outcome === "failed"
        ? "Merge the approved PR stopped: CI watcher failed. Open its Chat to see what happened."
        : "Merge the approved PR finished: Waiting for CI.";
    assert.deepEqual(told(), [stopped, [asked.id, first]]);
  });

test("a turn seen only from its end, as after a restart, still reports to the task's latest request", (t) => {
  const { reports, asked, said } = setup(t);
  reports.observe(CHAT, { type: "text-delta", text: "Merged.", startsMessage: true });
  reports.observe(CHAT, { type: "turn-completed" });
  assert.deepEqual(
    said.map((message) => [message.answers, message.text]),
    [[asked.id, "Merge the approved PR finished: Merged."]],
  );
});
