const assert = require("node:assert/strict");
const test = require("node:test");
const { parseChatLink } = require("@milagre/shared/chat-link");
const { setup, until } = require("./service-test-helpers.cjs");
const { routeTask } = require("./router.cjs");

const request = "Dispare as revisões da PR #42 em rdfood.";
const claim = "Disparei as revisões.";
const conversation = { intent: "chat", reply: claim };

test("a review request keeps its task, waits for Start now, and links its Chat only after delivery", async (t) => {
  const { orchestrator, store, ports, calls } = setup(t, { reply: conversation });
  orchestrator.saveSettings({ autoStart: false });
  const delivered = Promise.withResolvers();
  ports.send = async (message) => {
    calls.sent.push(message);
    await delivered.promise;
  };
  const task = await orchestrator.send(request);
  await until(() => store.task(task.id)?.state === "waiting");
  assert.equal(calls.emptyChats.length, 0);
  const messages = () => store.read().messages;
  const confirmed = () => messages().find((m) => m.role === "bot" && m.text.includes("milagre://chat"));
  const start = orchestrator.startNow(task.id);
  await until(() => calls.sent.length === 1);
  assert.equal(confirmed(), undefined);
  delivered.resolve();
  await start;
  const saved = store.task(task.id);
  assert.equal(saved.state, "started");
  assert.equal(saved.projectPath, "/p/rdfood");
  assert.equal(confirmed().taskId, saved.id);
  assert.equal(confirmed().answers, messages()[0].id);
  assert.deepEqual(parseChatLink(confirmed().text.match(/milagre:\/\/\S+/)[0]), { projectPath: saved.projectPath, sessionId: saved.sessionId });
  assert.ok(!messages().some((m) => m.text === claim));
});

for (const port of ["emptyChat", "send"]) {
  test(`review reports a ${port} failure without a start receipt`, async (t) => {
    const { orchestrator, store, ports } = setup(t, { reply: { intent: "review", project: "/p/rdfood", reply: claim } });
    orchestrator.saveSettings({ startDelaySeconds: 0 });
    ports[port] = async () => {
      throw new Error("Review dispatch failed");
    };
    const task = await orchestrator.send("Please have someone inspect this change.");
    await until(() => store.read().messages.some((m) => m.kind === "failed"));
    const { messages } = store.read();
    assert.equal(store.task(task.id).state, "failed");
    assert.ok(messages.some((m) => m.kind === "failed" && m.taskId === task.id && m.answers === messages[0].id && m.text === "Review dispatch failed"));
    assert.ok(!messages.some((m) => m.text === claim || m.text.includes("milagre://chat") || m.kind === "started"));
  });
}

test("a review status question stays conversational and a spoken dispatch cannot stream an invented receipt", async () => {
  for (const [prompt, expected] of [
    ["Review the PR #42", "task"],
    ["What happened to the review of PR #42?", "chat"],
    ["Do not review PR #42.", "chat"],
  ]) {
    const drafts = [];
    const route = await routeTask({
      prompt,
      projects: [{ path: "/p", name: "p" }],
      roles: [{ id: "build", enabled: true }],
      onReply: (draft) => drafts.push(draft),
      call: async ({ onText }) => {
        onText?.(JSON.stringify(conversation));
        return JSON.stringify(conversation);
      },
    });
    assert.equal(route.intent, expected);
    if (expected === "task") assert.deepEqual(drafts, []);
  }
});
