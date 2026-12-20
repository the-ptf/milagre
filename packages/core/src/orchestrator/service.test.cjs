const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { createOrchestratorStore } = require("./store.cjs");
const { createOrchestrator } = require("./service.cjs");
const { createTaskImages, joinImages } = require("./images.cjs");
const { routeTask } = require("./router.cjs");
const { normalizeOrchestratorSettings } = require("@milagre/shared/orchestrator");

const { setup, until, settled, PROJECTS } = require("./service-test-helpers.cjs");

test("a sent prompt starts a hidden task Chat in the routed Project on the least used account", async (t) => {
  const { orchestrator, store, calls, ports } = setup(t, {
    reply: { project: "/p/happiergym", role: "build", title: "Fix the rest timer", reason: "Mentions the gym app", confidence: 0.9 },
  });
  ports.accountUsage = async () => [
    { provider: "claude", accountId: "default", usedPercent: 100 },
    { provider: "claude", accountId: "unread", usedPercent: null },
    { provider: "claude", accountId: "team", usedPercent: 61 },
    { provider: "claude", accountId: "personal", usedPercent: 22 },
  ];
  const steps = [];
  for (const name of ["createWorktree", "emptyChat"]) {
    const port = ports[name];
    ports[name] = (...args) => (steps.push(store.read().tasks[0].step), port(...args));
  }
  const task = await orchestrator.send("the rest timer in my gym app skips when locked", { permissionMode: "full" });
  await settled(orchestrator, task.id);
  const saved = store.task(task.id);
  assert.deepEqual(steps, ["worktree", "chat"], "the card says what starting is doing at each step");
  assert.equal(saved.step, null);
  assert.equal(saved.state, "started");
  assert.equal(saved.outcome, "pull-request");
  assert.match(calls.sent[0].prompt, /open a pull request/);
  assert.equal(calls.sent[0].permissionMode, "full", "the task Chat starts in the sender's default permission mode");
  assert.equal(saved.projectPath, "/p/happiergym");
  assert.equal(saved.sessionId, 7);
  assert.equal(saved.accountId, "personal");
  assert.equal(calls.emptyChats[0].options.orchestrator.hidden, true);
  assert.deepEqual(calls.emptyChats[0].options.orchestrator.accounts, { claude: "personal" });
  assert.equal(calls.sent[0].provider, "claude");
  assert.equal(calls.sent[0].model, "claude-opus-5-5");
  assert.equal(calls.sent[0].worktreeId, "wt-1");
});

test("first-turn usage limits retry each available account once, even during the original send", async (t) => {
  const { orchestrator, store, calls, ports } = setup(t, {
    reply: { project: "/p/happiergym", role: "build", title: "Fix the rest timer", confidence: 0.9 },
  });
  const initial = Promise.withResolvers();
  const order = [];
  ports.accountUsage = async () => ["personal", "team", "last"].map((accountId, i) => ({ provider: "claude", accountId, usedPercent: 20 + 20 * i }));
  ports.send = async (request) => {
    calls.sent.push(request);
    const { claude } = calls.emptyChats.at(-1).options.orchestrator.accounts;
    order.push(claude);
    if (claude === "last") return;
    const key = ports.chatKey(request.projectPath, request.sessionId);
    const event = { type: "turn-failed", limit: { provider: "claude", accountId: claude } };
    orchestrator.observe(key, { type: "turn-started" });
    orchestrator.observe(key, event);
    orchestrator.observe(key, event);
    assert.ok(orchestrator.limitRouting(key));
    if (claude === "personal") await initial.promise;
  };
  const task = await orchestrator.send("fix the rest timer");
  await until(() => calls.sent.length === 1);
  assert.equal(calls.archived.length, 0);
  initial.resolve();
  await until(() => store.task(task.id).accountId === "last" && !orchestrator.isStarting(task.id));
  assert.deepEqual(order, ["personal", "team", "last"]);
  assert.deepEqual(
    calls.archived.map(({ sessionId }) => sessionId),
    [7, 8],
  );
  assert.ok(calls.sent.every(({ worktreeId, body }) => worktreeId === "wt-1" && body === "fix the rest timer"));
  assert.ok(!store.read().messages.some((message) => message.kind === "failed"));
});

test("when cached usage shows every available account is full, Angelo alerts without creating a Chat", async (t) => {
  const { orchestrator, store, calls } = setup(t, {
    reply: { project: "/p/happiergym", role: "build", title: "Fix the rest timer", confidence: 0.9 },
    now: () => Date.parse("2026-12-04T15:00:00Z"),
    extraPorts: {
      accountAvailable: async () => false,
      accountUsage: async () => [
        { provider: "claude", accountId: "personal", usedPercent: 100, resetsAt: "2026-12-08T20:00:00Z" },
        { provider: "claude", accountId: "team", usedPercent: 100, resetsAt: "2026-12-09T22:00:00Z" },
      ],
    },
  });
  const task = await orchestrator.send("fix the rest timer");
  await settled(orchestrator, task.id);
  assert.equal(store.task(task.id).state, "failed");
  assert.deepEqual(store.task(task.id).limit, { provider: "claude", resetsAt: "2026-12-08T20:00:00.000Z" });
  assert.equal(calls.emptyChats.length, 0);
  const alert = store.read().messages.find((message) => message.taskId === task.id && message.kind === "failed");
  assert.match(alert.text, /Fix the rest timer.*all available Claude accounts have reached their usage limit/);
  assert.match(alert.text, /The next known reset is Dec 8/);
});

test("when each attempted account hits its usage limit, Angelo alerts once and keeps the last Chat for recovery", async (t) => {
  const { orchestrator, store, calls, ports } = setup(t, {
    reply: { project: "/p/happiergym", role: "build", title: "Fix the rest timer", confidence: 0.9 },
    extraPorts: { accountAvailable: async () => false },
  });
  const task = await orchestrator.send("fix the rest timer");
  await settled(orchestrator, task.id);
  const failure = (sessionId) => {
    const key = ports.chatKey("/p/happiergym", sessionId);
    const event = { type: "turn-failed", limit: { provider: "claude" } };
    orchestrator.observe(key, event);
    orchestrator.observe(key, event);
    return orchestrator.limitRouting(key);
  };
  assert.equal(await failure(7), true);
  await until(() => store.task(task.id).accountId === "team" && !orchestrator.isStarting(task.id));
  assert.equal(await failure(8), false);
  assert.equal(calls.sent.length, 2);
  assert.equal(calls.archived.length, 1);
  assert.equal(store.task(task.id).sessionId, 8);
  const alerts = store.read().messages.filter((message) => message.taskId === task.id && message.kind === "failed");
  assert.equal(alerts.length, 1);
  assert.match(alerts[0].text, /all available Claude accounts have reached their usage limit.*Try again after an account resets/);
});

test("a first-turn limit with a follow-up queued in its Chat keeps that Chat and hands recovery back", async (t) => {
  const queued = [];
  const { orchestrator, store, calls, ports } = setup(t, {
    reply: { project: "/p/happiergym", role: "build", title: "Fix the rest timer", confidence: 0.9 },
    extraPorts: { hasQueued: async (projectPath, sessionId) => queued.includes(ports.chatKey(projectPath, sessionId)) },
  });
  const task = await orchestrator.send("fix the rest timer");
  await settled(orchestrator, task.id);
  const key = ports.chatKey("/p/happiergym", 7);
  queued.push(key);
  orchestrator.observe(key, { type: "turn-failed", limit: { provider: "claude", accountId: "personal" } });
  assert.equal(await orchestrator.limitRouting(key), false);
  assert.deepEqual(calls.stopped, [], "a declined move leaves the Chat's own limit recovery able to run");
  assert.equal(calls.archived.length, 0);
  assert.equal(calls.emptyChats.length, 1);
  assert.equal(calls.sent.length, 1);
  assert.equal(store.task(task.id).sessionId, 7);
  assert.equal(store.task(task.id).state, "started");
  assert.deepEqual(store.task(task.id).limit, { provider: "claude", resetsAt: null });
});

test("when the replacement Chat can't be made, the limited task keeps its Chat and hands recovery back", async (t) => {
  const { orchestrator, store, calls, ports } = setup(t, {
    reply: { project: "/p/happiergym", role: "build", title: "Fix the rest timer", confidence: 0.9 },
  });
  const task = await orchestrator.send("fix the rest timer");
  await settled(orchestrator, task.id);
  ports.emptyChat = async () => {
    throw new Error("The Worktree is gone.");
  };
  const key = ports.chatKey("/p/happiergym", 7);
  orchestrator.observe(key, { type: "turn-failed", limit: { provider: "claude", accountId: "personal" } });
  assert.equal(await orchestrator.limitRouting(key), false);
  assert.equal(calls.archived.length, 0);
  assert.equal(calls.sent.length, 1);
  assert.equal(store.task(task.id).sessionId, 7);
  assert.equal(store.task(task.id).state, "started");
  assert.equal(store.task(task.id).accountId, "personal");
  assert.deepEqual(store.task(task.id).limit, { provider: "claude", resetsAt: null });
  assert.ok(!orchestrator.isStarting(task.id));
  assert.ok(!store.read().messages.some((message) => message.taskId === task.id && message.kind === "failed"));
});

test("when the limited Chat won't stop, the replacement stays unsent and the task goes back to its unarchived Chat", async (t) => {
  const { orchestrator, store, calls, ports } = setup(t, {
    reply: { project: "/p/happiergym", role: "build", title: "Fix the rest timer", confidence: 0.9 },
  });
  const task = await orchestrator.send("fix the rest timer");
  await settled(orchestrator, task.id);
  ports.archive = async (projectPath, sessionId) => {
    calls.archived.push({ projectPath, sessionId });
    return { stopped: sessionId === 7 ? Promise.reject(new Error("The agent didn't exit.")) : Promise.resolve() };
  };
  const key = ports.chatKey("/p/happiergym", 7);
  orchestrator.observe(key, { type: "turn-failed", limit: { provider: "claude", accountId: "personal" } });
  assert.equal(await orchestrator.limitRouting(key), false);
  assert.equal(calls.sent.length, 1, "nothing reaches the replacement while the first agent may still run in the Worktree");
  assert.deepEqual(calls.archived, [
    { projectPath: "/p/happiergym", sessionId: 7 },
    { projectPath: "/p/happiergym", sessionId: 8 },
  ]);
  assert.deepEqual(calls.unarchived, [{ projectPath: "/p/happiergym", sessionId: 7 }]);
  assert.equal(store.task(task.id).sessionId, 7);
  assert.equal(store.task(task.id).state, "started");
  assert.equal(store.task(task.id).accountId, "personal");
  assert.deepEqual(store.task(task.id).limit, { provider: "claude", resetsAt: null });
  assert.ok(!orchestrator.isStarting(task.id));
});

test("a first turn that hits a usage limit moves the task to a role on a provider with room, and later sends skip it", async (t) => {
  const { orchestrator, store, calls, ports } = setup(t, {
    reply: { project: "/p/happiergym", role: "build", title: "Fix the rest timer", reason: "Mentions the gym app", confidence: 0.9 },
  });
  ports.accountUsage = async () => [{ provider: "claude", accountId: "personal", usedPercent: 22 }];
  const task = await orchestrator.send("fix the rest timer");
  await settled(orchestrator, task.id);
  const first = store.task(task.id);
  orchestrator.observe(`${first.projectPath}#${first.sessionId}`, { type: "turn-failed", limit: { provider: "claude", resetsAt: "1970-01-02T00:00:00Z" } });
  await until(() => calls.sent.length === 2);
  assert.equal(calls.sent[1].provider, "codex");
  assert.deepEqual(calls.archived, [{ projectPath: "/p/happiergym", sessionId: first.sessionId }]);
  await until(() => store.task(task.id).provider === "codex");
  assert.match(store.task(task.id).reason.role, /Claude is at its usage limit/);
  const next = await orchestrator.send("and the timer sound");
  await settled(orchestrator, next.id);
  assert.equal(store.task(next.id).provider, "codex", "a later task skips the limited account");
});

test("a limit after the task did some work keeps its Chat and says so on the card", async (t) => {
  const { orchestrator, store, calls } = setup(t, {
    reply: { project: "/p/happiergym", role: "build", title: "Fix the rest timer", reason: "Mentions the gym app", confidence: 0.9 },
  });
  const task = await orchestrator.send("fix the rest timer");
  await settled(orchestrator, task.id);
  const key = `${store.task(task.id).projectPath}#${store.task(task.id).sessionId}`;
  orchestrator.observe(key, { type: "step-started", step: { id: "command-1", kind: "shell" } });
  orchestrator.observe(key, { type: "turn-failed", limit: { provider: "claude", resetsAt: "1970-01-02T00:00:00Z" } });
  assert.equal(orchestrator.limitRouting(key), undefined);
  assert.equal(calls.sent.length, 1);
  assert.deepEqual(store.task(task.id).limit, { provider: "claude", resetsAt: "1970-01-02T00:00:00Z" });
  orchestrator.observe(key, { type: "turn-started" });
  assert.equal(store.task(task.id).limit, null);
});

test("with no matching Project the task waits for the owner, then starts where they pick", async (t) => {
  const { orchestrator, store, calls } = setup(t, {
    reply: { project: null, role: "build", title: "Write a poem", reason: "Nothing matched", confidence: 0.2 },
  });
  const task = await orchestrator.send("write me a poem about deploys");
  await settled(orchestrator, task.id);
  assert.equal(store.task(task.id).state, "needs-project");
  assert.equal(calls.sent.length, 0);
  assert.equal((await orchestrator.pickProject(task.id, "/p/rdfood")).state, "routing", "picking returns at once");
  await until(() => store.task(task.id).state === "started");
  assert.equal(store.task(task.id).projectPath, "/p/rdfood");
  assert.equal(store.read().memory.trust.project.corrected, 1, "picking the Project is a correction the memory learns");
});

const PNG = `data:image/png;base64,${Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]).toString("base64")}`;

test("images sent with a task wait on disk through Pick a Project and reach the task Chat", async (t) => {
  const { orchestrator, store, calls, ports, dir } = setup(t, {
    reply: { project: null, role: "build", title: "Fix this screen", reason: "Nothing matched", confidence: 0.2 },
  });
  const task = await orchestrator.send("", { images: [{ id: "a", name: "Screen.png", dataUrl: PNG }] });
  await settled(orchestrator, task.id);
  assert.equal(store.task(task.id).images, 1);
  assert.equal(store.task(task.id).state, "needs-project");
  const restarted = createOrchestrator({
    store,
    ports: { ...ports, images: createTaskImages({ dir: path.join(dir, "orchestrator-images") }) },
    now: () => 1000,
  });
  await restarted.pickProject(task.id, "/p/rdfood");
  await until(() => calls.sent.length === 1);
  assert.deepEqual(calls.sent[0].images, [{ id: "a", name: "Screen.png", dataUrl: PNG }]);
  assert.equal(calls.sent[0].body, "Look at the attached images.");
  restarted.dismiss(task.id);
  assert.equal(ports.images.load(task.id), null, "dismissing drops the task's images");
});

test("a router that sees images gets the photos, and the message keeps them after its task is gone", async (t) => {
  const requests = [];
  const call = async (request) => {
    requests.push(request);
    return JSON.stringify({ intent: "chat", reply: "That's a timeout opening a Chat." });
  };
  call.seesImages = true;
  const { orchestrator, store, ports } = setup(t, { extraPorts: { routerCall: () => call } });
  const image = { id: "a", name: "Screen.png", dataUrl: PNG };
  const task = await orchestrator.send("what is this?", { images: [image] });
  await settled(orchestrator, task.id);
  assert.deepEqual(requests[0].images, [image]);
  assert.match(requests[0].prompt, /attached this photo/);
  const sent = store.read().messages.find((message) => message.role === "user");
  assert.equal(store.task(task.id), null, "a chat answer drops the task");
  assert.deepEqual(orchestrator.messageImages(sent.id), [image]);
  assert.equal(ports.images.load(task.id), null);

  const blind = async (request) => {
    requests.push(request);
    return null;
  };
  const other = setup(t, { extraPorts: { routerCall: () => blind } });
  const second = await other.orchestrator.send("look", { images: [image] });
  await settled(other.orchestrator, second.id);
  assert.equal(requests[1].images, undefined, "a router that can't see images isn't sent them");
  assert.match(requests[1].prompt, /You can't see them/);
});

test("the Orchestrator learns quietly from what the owner says, and not at all with learning off", async (t) => {
  const asked = [];
  const learnCall = () => async (request) => {
    asked.push(request.prompt);
    return JSON.stringify({ add: [{ text: "You want PR titles in Portuguese", group: "work", project: null }], update: [], forget: [] });
  };
  const { orchestrator, store } = setup(t, { reply: { intent: "chat", reply: "Noted." }, extraPorts: { learnCall } });
  await orchestrator.send("from now on write PR titles in Portuguese");
  await until(() => store.read().memory.notes.length === 1);
  assert.match(asked[0], /from now on write PR titles in Portuguese/);
  assert.equal(store.read().memory.notes[0].text, "You want PR titles in Portuguese");
  assert.deepEqual(
    store.read().messages.map((message) => message.role),
    ["user", "bot"],
    "nothing about the memory shows in the thread",
  );

  orchestrator.saveSettings({ learnFromChat: false });
  await orchestrator.send("also use pnpm everywhere");
  await until(() => store.read().messages.filter((message) => message.role === "bot").length === 2);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(asked.length, 1, "with learning off the model isn't asked");
});

test("a recorded video reaches the task Chat as a file it can open, and the thread keeps it on the message", async (t) => {
  let root = "";
  const { orchestrator, store, calls, dir } = setup(t, {
    reply: { project: "/p/happiergym", role: "build", title: "Fix the flicker", confidence: 0.9 },
    extraPorts: { uploadsRoot: () => root },
  });
  root = path.join(dir, "uploads");
  const file = path.join(root, "a1", "Video.mp4");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "video");
  const task = await orchestrator.send("", { videos: [{ name: "Video.mp4", path: file }] });
  await until(() => calls.sent.length === 1);
  assert.deepEqual(calls.sent[0].files, [file]);
  assert.equal(calls.sent[0].body, `Look at the attached video.\n\nAttached videos:\n${file}`);
  assert.deepEqual(store.task(task.id).videos, [{ name: "Video.mp4", path: file }]);
  const sent = store.read().messages.find((message) => message.role === "user");
  assert.deepEqual(sent.videos, [{ name: "Video.mp4", path: file }]);
  assert.equal(sent.text, "");
});

test("a video that isn't an upload on this computer fails the send before a task is made", async (t) => {
  let root = "";
  const { orchestrator, store, dir } = setup(t, { extraPorts: { uploadsRoot: () => root } });
  root = path.join(dir, "uploads");
  const outside = path.join(dir, "secret.mp4");
  fs.writeFileSync(outside, "video");
  await assert.rejects(() => orchestrator.send("look", { videos: [{ name: "secret.mp4", path: outside }] }), /no longer on this computer/);
  await assert.rejects(
    () => orchestrator.send("look", { videos: [{ name: "gone.mp4", path: path.join(root, "x", "gone.mp4") }] }),
    /no longer on this computer/,
  );
  await assert.rejects(
    () => orchestrator.send("look", { videos: [{ name: "up.mp4", path: path.join(root, "..", "secret.mp4") }] }),
    /no longer on this computer/,
  );
  await assert.rejects(() => orchestrator.send("look", { videos: [{ path: outside }] }), /missing its name/);
  assert.equal(store.read().tasks.length, 0);
});

test("a bad or excess image fails the send before a task is made", async (t) => {
  const { orchestrator, store } = setup(t);
  await assert.rejects(() => orchestrator.send("look", { images: [{ id: "a", name: "x.png", dataUrl: "data:text/plain;base64,aGk=" }] }), /PNG, JPEG/);
  const many = Array.from({ length: 11 }, (_, index) => ({ id: String(index), name: "x.png", dataUrl: PNG }));
  await assert.rejects(() => orchestrator.send("look", { images: many }), /at most 10/);
  assert.equal(store.read().tasks.length, 0);
});

test("sending is refused while the Orchestrator is off", async (t) => {
  const { orchestrator } = setup(t, { enabled: false });
  await assert.rejects(() => orchestrator.send("anything"), /Church/);
});

test("moving to the sidebar clears the hidden flag; undo stops and archives the Chat", async (t) => {
  const { orchestrator, store, calls } = setup(t, {
    reply: { project: "/p/rdfood", role: "security", title: "Audit login", reason: "rdfood auth", confidence: 0.9 },
  });
  const task = await orchestrator.send("audit rdfood login for token leaks");
  await settled(orchestrator, task.id);
  await orchestrator.showInSidebar(task.id, true);
  assert.deepEqual(calls.hidden, [{ projectPath: "/p/rdfood", sessionId: 7, hidden: false }]);
  await orchestrator.undo(task.id);
  assert.deepEqual(calls.stopped, ["/p/rdfood#7"]);
  assert.deepEqual(calls.archived, [{ projectPath: "/p/rdfood", sessionId: 7 }]);
  assert.equal(store.task(task.id), null);
});

test("the owner moves a task between columns and deletes it with its Chat", async (t) => {
  const { orchestrator, store, calls, ports } = setup(t, {
    reply: { project: "/p/rdfood", role: "build", title: "Fix login", reason: "rdfood auth", confidence: 0.9 },
  });
  const task = await orchestrator.send("fix rdfood login");
  await settled(orchestrator, task.id);
  await orchestrator.move(task.id, "review");
  await orchestrator.move(task.id, "done");
  assert.deepEqual(
    calls.placed.map((entry) => entry.column),
    ["review", "done"],
  );
  assert.deepEqual(calls.placed[0], { projectPath: "/p/rdfood", sessionId: 7, column: "review" });
  await assert.rejects(() => orchestrator.move(task.id, "sideways"), /Running, Needs you, In review or Done/);
  await orchestrator.remove(task.id);
  assert.deepEqual(calls.deleted, [{ projectPath: "/p/rdfood", sessionId: 7 }]);
  assert.deepEqual(calls.archived, [], "a deleted Chat isn't archived too");
  assert.equal(store.task(task.id), null);

  const kept = await orchestrator.send("fix rdfood signup");
  await settled(orchestrator, kept.id);
  ports.deleteChat = async () => {
    throw new Error("disk full");
  };
  await orchestrator.remove(kept.id);
  assert.deepEqual(calls.archived, [{ projectPath: "/p/rdfood", sessionId: 8 }], "a Chat that can't be deleted is archived instead of left hidden");
  assert.equal(store.task(kept.id), null);
});

test("the router falls back to keywords when the model is unavailable or vague", async () => {
  const projects = [
    { path: "/p/happiergym", name: "happiergym", hints: "gym app with a rest timer" },
    { path: "/p/rdfood", name: "rdfood", hints: "restaurant ordering" },
  ];
  const roles = normalizeOrchestratorSettings(null).roles;
  const none = await routeTask({ prompt: "the rest timer is broken", projects, roles, call: null });
  assert.equal(none.projectPath, "/p/happiergym");
  assert.equal(none.by, "keywords");
  const broken = await routeTask({ prompt: "the rest timer is broken", projects, roles, call: async () => "not json" });
  assert.equal(broken.by, "keywords");
  const invented = await routeTask({
    prompt: "the rest timer is broken",
    projects,
    roles,
    call: async () => JSON.stringify({ project: "/p/elsewhere", role: "build", title: "x", reason: "y", confidence: 0.3 }),
  });
  assert.equal(invented.projectPath, "/p/happiergym", "a Project outside the list is ignored");
});

test("a task stays here when the roomier computer lacks a secret its unattended run needs, or holds it for another Project", async (t) => {
  const asked = [];
  const remote = {
    enabled: () => true,
    list: () => [{ id: "studio-id", name: "Studio" }],
    invoke: async (id, method) => {
      asked.push(method);
      if (method === "orchestrator:capacity")
        return {
          cpu: 0.1,
          memoryFree: 0.8,
          agents: 0,
          secrets: [{ name: "ASC_KEY_ID", projects: ["github.com/me/other-app"] }],
          projects: [{ path: "/Users/s/happiergym", name: "happiergym", origin: "git@github.com:me/happiergym" }],
        };
      return { id: "remote-task", state: "routing" };
    },
  };
  const { orchestrator, store } = setup(t, {
    remote,
    extraPorts: {
      requiredSecrets: async () => ["ASC_KEY_ID"],
      secretsReaching: (secrets) =>
        secrets.filter((secret) => secret.projects === "all" || secret.projects.includes("github.com/me/happiergym")).map((secret) => secret.name),
    },
    reply: { project: "/p/happiergym", role: "build", title: "Fix the rest timer", reason: "Mentions the gym app", confidence: 0.9 },
  });
  const task = await orchestrator.send("the rest timer in my gym app skips");
  await settled(orchestrator, task.id);
  assert.equal(store.task(task.id).computer ?? null, null);
  assert.equal(asked.includes("orchestrator:start-here"), false);
  assert.deepEqual(store.task(task.id).room, { cpu: 0.7, memoryFree: 0.2, agents: 3 }, "keeps the room this computer had when the task stayed");
});

test("a task goes to the paired computer with the most room when its Project is there too, without waking offline ones", async (t) => {
  const invoked = [];
  const remote = {
    enabled: () => true,
    list: () => [
      { id: "studio-id", name: "Studio", online: true },
      { id: "away-id", name: "Away", online: false },
    ],
    invoke: async (id, method, args) => {
      invoked.push([id, method, args]);
      if (method === "orchestrator:read")
        return {
          tasks: [
            {
              id: "remote-task",
              state: "started",
              projectPath: "/Users/s/happiergym",
              sessionId: 3,
              title: "Fix the rest timer",
              model: "claude-opus-5-5",
              reason: { project: "x" },
            },
          ],
        };
      if (method === "orchestrator:capacity")
        return {
          cpu: 0.1,
          memoryFree: 0.8,
          agents: 0,
          projects: [{ path: "/Users/s/happiergym", name: "happiergym", origin: "git@github.com:me/happiergym" }],
        };
      return { id: "remote-task", state: "routing" };
    },
  };
  const { orchestrator, store, calls } = setup(t, {
    remote,
    reply: { project: "/p/happiergym", role: "build", title: "Fix the rest timer", reason: "Mentions the gym app", confidence: 0.9 },
  });
  const task = await orchestrator.send("the rest timer in my gym app skips");
  await until(() => store.task(task.id).sessionId === 3);
  const saved = store.task(task.id);
  assert.equal(saved.computer, "Studio");
  assert.equal(saved.state, "started");
  assert.equal(saved.model, "claude-opus-5-5");
  assert.equal(saved.remoteTaskId, "remote-task");
  assert.equal(saved.projectPath, "/Users/s/happiergym");
  assert.match(saved.reason.computer, /Studio has the most room/);
  assert.deepEqual(saved.room, { cpu: 0.1, memoryFree: 0.8, agents: 0 }, "keeps the room Studio reported when it was picked");
  assert.equal(calls.sent.length, 0, "nothing started on this computer");
  assert.equal(
    invoked.some(([id]) => id === "away-id"),
    false,
    "an offline computer isn't woken to ask for room",
  );
  assert.equal(invoked.find(([, method]) => method === "orchestrator:start-here")[2][0].outcome, "pull-request");
  await orchestrator.move(task.id, "needs");
  assert.deepEqual(invoked.at(-1), ["studio-id", "orchestrator:task:move", ["remote-task", "needs"]]);
  await orchestrator.undo(task.id);
  assert.deepEqual(invoked.at(-1), ["studio-id", "orchestrator:task:undo", ["remote-task"]]);
});

test("@project: and @computer: decide where a task runs, and its Chat reads them as plain names", async (t) => {
  const invoked = [];
  const remote = {
    enabled: () => true,
    thisMac: () => "victor",
    list: () => [{ id: "studio-id", name: "Studio" }],
    invoke: async (id, method, args) => {
      invoked.push([method, args]);
      if (method === "orchestrator:capacity")
        return {
          cpu: 0.95,
          memoryFree: 0.05,
          agents: 9,
          projects: [{ path: "/Users/s/happiergym", name: "happiergym", origin: "git@github.com:me/happiergym" }],
        };
      if (method === "orchestrator:read") return { tasks: [] };
      return { id: "remote-task", state: "routing" };
    },
  };
  const { orchestrator, store } = setup(t, {
    remote,
    reply: { project: "/p/rdfood", role: "build", title: "Fix the rest timer", reason: "Guessed", confidence: 0.9 },
  });
  const task = await orchestrator.send("/tldr the rest timer notes in @project:happiergym on @computer:Studio");
  await until(() => invoked.some(([method]) => method === "orchestrator:start-here"));
  const saved = store.task(task.id);
  assert.equal(saved.computer, "Studio", "the named computer wins over the one with the most room");
  assert.equal(saved.reason.project, "You named it");
  const [, [sent]] = invoked.find(([method]) => method === "orchestrator:start-here");
  assert.equal(sent.origin, "git@github.com:me/happiergym");
  assert.equal(sent.prompt, "/tldr the rest timer notes in happiergym on Studio");
});

test("a named computer that can't take the task leaves it here and says why; a brief keeps the skill it opened with", async (t) => {
  const { orchestrator, store } = setup(t, {
    remote: { enabled: () => true, thisMac: () => "victor", list: () => [], invoke: async () => null },
    reply: {
      project: "/p/happiergym",
      role: "build",
      title: "Fix the rest timer",
      reason: "Gym app",
      confidence: 0.9,
      summary: "Fix the rest timer",
      prompt: "Fix the rest timer in happiergym so it never skips a set.",
    },
  });
  const task = await orchestrator.send("/tldr fix the rest timer on @computer:Studio");
  await until(() => store.task(task.id).state !== "routing");
  assert.equal(store.task(task.id).prompt, "/tldr Fix the rest timer in happiergym so it never skips a set.");
  await orchestrator.startNow(task.id);
  await until(() => Boolean(store.task(task.id).reason.computer));
  assert.match(store.task(task.id).reason.computer, /^Studio couldn't take it/);
});

test("a lookup that names another computer becomes a reply-only task placed there, not a look at this computer's copy", async (t) => {
  const invoked = [];
  const remote = {
    enabled: () => true,
    thisMac: () => "victor",
    list: () => [{ id: "studio-id", name: "Studio" }],
    invoke: async (id, method, args) => {
      invoked.push([method, args]);
      if (method === "orchestrator:capacity")
        return {
          cpu: 0.9,
          memoryFree: 0.1,
          agents: 5,
          projects: [{ path: "/Users/s/happiergym", name: "happiergym", origin: "git@github.com:me/happiergym" }],
        };
      if (method === "orchestrator:read") return { tasks: [] };
      return { id: "remote-task", state: "routing" };
    },
  };
  const { orchestrator, store } = setup(t, { remote, reply: { intent: "assist", reply: "Checking." } });
  const task = await orchestrator.send("what does the rest timer default to in @project:happiergym on @computer:Studio?");
  await until(() => invoked.some(([method]) => method === "orchestrator:start-here"));
  const [, [sent]] = invoked.find(([method]) => method === "orchestrator:start-here");
  assert.equal(sent.outcome, "reply");
  assert.equal(store.task(task.id).computer, "Studio");
});

test("with a single Project it starts there instead of asking", async (t) => {
  const { orchestrator, store, calls } = setup(t, {
    reply: { project: null, role: "build", title: "Explain notes", reason: "Nothing matched", confidence: 0.2 },
  });
  const only = PROJECTS.splice(1);
  t.after(() => PROJECTS.push(...only));
  const task = await orchestrator.send("explain what notes.txt in this repo is for");
  await settled(orchestrator, task.id);
  assert.equal(store.task(task.id).state, "started");
  assert.equal(store.task(task.id).projectPath, "/p/happiergym");
  assert.equal(calls.sent.length, 1);
});

test("a paired computer on an older Milagre shows online with its memory, but can't take tasks", async (t) => {
  const remote = {
    enabled: () => true,
    list: () => [
      { id: "old", name: "Old Mac", online: true, hostId: "host-old" },
      { id: "away", name: "Away", online: false },
    ],
    invoke: async (id, method) => {
      if (method === "computer:resources:read") return { memory: { total: 100, available: 25 } };
      throw new Error(`unknown command ${method}`);
    },
  };
  const { orchestrator } = setup(t, { remote });
  const [old, away] = await orchestrator.computers();
  assert.deepEqual(old, { id: "old", name: "Old Mac", hostId: "host-old", online: true, cpu: null, memoryFree: 0.25, agents: null, takesTasks: false });
  assert.equal(away.online, false);
  assert.equal("hostId" in away, false, "A computer without a hostId lists none, so the phone can't match it");
});

test("new tasks keep their outcome through settings edits, restarts and rerouting", async (t) => {
  const { orchestrator, store, calls, ports, dir } = setup(t);
  orchestrator.saveSettings({ outcome: "merged" });
  const task = await orchestrator.send("fix happiergym timer");
  orchestrator.saveSettings({ outcome: "reply" });
  await settled(orchestrator, task.id);
  assert.equal(store.task(task.id).outcome, "merged");
  assert.match(calls.sent[0].prompt, /only after its pull request is merged/);
  assert.match(calls.sent[0].prompt, /ask the owner before merging/);
  assert.equal(calls.sent[0].body, "fix happiergym timer");
  const reloaded = createOrchestratorStore({ file: path.join(dir, "orchestrator.json") });
  const restarted = createOrchestrator({ store: reloaded, ports });
  await restarted.reroute(task.id, { role: "security" });
  await until(() => calls.sent.length === 2);
  assert.equal(reloaded.task(task.id).outcome, "merged");
  assert.match(calls.sent[1].prompt, /only after its pull request is merged/);
  const next = await restarted.send("explain happiergym timer");
  await settled(restarted, next.id);
  assert.equal(reloaded.task(next.id).outcome, "reply");
  assert.match(calls.sent[2].prompt, /report the result/);
});

test("the Orchestrator's permission mode overrides the sending device's default", async (t) => {
  const { orchestrator, calls } = setup(t);
  orchestrator.saveSettings({ permissionMode: "ask" });
  const asked = await orchestrator.send("fix happiergym timer", { permissionMode: "full" });
  await settled(orchestrator, asked.id);
  assert.equal(calls.sent[0].permissionMode, "ask");
  orchestrator.saveSettings({ permissionMode: "chat" });
  const followed = await orchestrator.send("explain happiergym timer");
  await settled(orchestrator, followed.id);
  assert.equal(calls.sent[1].permissionMode, "auto", "an agent's send with no device default runs in Auto");
});

test("a task received from another computer keeps the sender's outcome", async (t) => {
  const { orchestrator, store, calls } = setup(t);
  orchestrator.saveSettings({ outcome: "reply", permissionMode: "full" });
  const task = await orchestrator.startHere({
    prompt: "fix timer",
    title: "Fix timer",
    origin: "git@github.com:me/happiergym",
    role: "build",
    outcome: "merged",
    permissionMode: "ask",
  });
  await until(() => calls.sent.length === 1);
  assert.equal(store.task(task.id).outcome, "merged");
  assert.equal(calls.sent[0].permissionMode, "ask", "the sender already picked the mode");
  assert.match(calls.sent[0].prompt, /only after its pull request is merged/);
});

test("agents can set the outcome through the same settings dispatcher", async (t) => {
  const { orchestrator } = setup(t);
  const { orchestratorMcpMethods } = require("./mcp.cjs");
  const { managementToolGroups } = require("../local-mcp-tools.cjs");
  const { createLocalMcpRegistry } = require("../local-mcp-registry.cjs");
  const host = orchestratorMcpMethods({ read: orchestrator.snapshot, saveSettings: orchestrator.saveSettings, send: orchestrator.send });
  let revision = 1;
  const registry = createLocalMcpRegistry({
    connection: () => ({ revision, grants: { projects: { projectPaths: ["/p/happiergym"], capabilities: ["read", "create"] } } }),
  });
  for (const group of managementToolGroups({ host })) registry.registerToolGroup(group);
  const tool = registry.toolsFor("outside").find((entry) => entry.name === "orchestrator_outcome");
  assert.ok(tool, "the outcome tool uses a capability the projects grant supports");
  await tool.run({ outcome: "reply" });
  assert.equal(orchestrator.snapshot().settings.outcome, "reply");
  revision++;
  await assert.rejects(() => tool.run({ outcome: "merged" }), /changed or revoked/);
  assert.equal(orchestrator.snapshot().settings.outcome, "reply");
});

const BRIEFED = {
  intent: "task",
  project: "/p/rdfood",
  role: "build",
  title: "Dark mode switch in Settings",
  reason: "Mentions bankline settings",
  confidence: 0.9,
  reply: "On it. That's the Settings screen in rdfood.",
  summary: "Add a theme option to Settings.",
  assumptions: ["The Expo app", "Colors from theme/colors.ts"],
  prompt: "In rdfood, add a theme setting to SettingsScreen.tsx. Done when a PR shows light and dark.",
  question: null,
};

const messagesOf = (store) => store.read().messages.map(({ role, kind, text, pending }) => ({ role, kind, text, pending }));

test("a question for the Orchestrator gets its reply in the conversation and starts no task", async (t) => {
  const { orchestrator, store, calls } = setup(t, {
    reply: { ...BRIEFED, intent: "chat", reply: "Two tasks are running.", project: null, prompt: null, summary: null },
  });
  const task = await orchestrator.send("what's running?");
  await until(() => store.read().messages.length === 2);
  assert.deepEqual(messagesOf(store), [
    { role: "user", kind: "text", text: "what's running?", pending: false },
    { role: "bot", kind: "text", text: "Two tasks are running.", pending: false },
  ]);
  assert.equal(store.task(task.id), null);
  assert.equal(store.read().messages[0].taskId, null);
  assert.equal(store.read().messages[1].answers, store.read().messages[0].id, "a call speaks the reply that answers what was said");
  assert.equal(calls.emptyChats.length, 0);
});

test("a briefed task waits the owner's window with the expanded prompt, and Start now starts it", async (t) => {
  const { orchestrator, store, calls } = setup(t, { reply: BRIEFED });
  const task = await orchestrator.send("dark mode on bankline settings");
  await until(() => store.task(task.id)?.state === "waiting");
  const waiting = store.task(task.id);
  assert.equal(waiting.startAt, 1000 + 10_000);
  assert.equal(waiting.request, "dark mode on bankline settings");
  assert.equal(waiting.prompt, BRIEFED.prompt);
  const brief = store.read().messages.find((message) => message.kind === "brief");
  assert.equal(brief.text, BRIEFED.reply);
  assert.deepEqual(brief.brief.assumptions, BRIEFED.assumptions);
  assert.equal(calls.sent.length, 0, "nothing starts inside the window");
  await orchestrator.startNow(task.id);
  assert.equal(store.task(task.id).state, "started");
  assert.equal(calls.sent[0].body, BRIEFED.prompt);
  assert.equal(store.read().messages.at(-1).kind, "started");
});

test("a task the Orchestrator asked about waits for the answer, which joins its prompt", async (t) => {
  const question = {
    text: "Should it follow the phone's setting?",
    options: [
      { label: "System, Light and Dark", description: "Follows the phone" },
      { label: "Only Light and Dark", description: "Simpler" },
    ],
  };
  const { orchestrator, store } = setup(t, { reply: { ...BRIEFED, question } });
  const task = await orchestrator.send("dark mode on bankline settings");
  await until(() => store.task(task.id)?.state === "needs-answer");
  assert.deepEqual(store.task(task.id).question, question);
  await orchestrator.answer(task.id, "Only Light and Dark");
  const answered = store.task(task.id);
  assert.equal(answered.state, "waiting");
  assert.equal(answered.question, null);
  assert.match(answered.prompt, /Should it follow the phone's setting\? Only Light and Dark$/);
  assert.deepEqual(messagesOf(store).at(-1), { role: "user", kind: "answer", text: "Only Light and Dark", pending: false });
});

test("cancelling a waiting task drops it, says so, and the router still reads it when the next message revises it", async (t) => {
  const prompts = [];
  const routerCall = () => async (request) => (prompts.push(request.prompt), JSON.stringify(BRIEFED));
  const { orchestrator, store, calls } = setup(t, { reply: BRIEFED, extraPorts: { routerCall } });
  const task = await orchestrator.send("dark mode on bankline settings");
  await until(() => store.task(task.id)?.state === "waiting");
  await orchestrator.cancel(task.id);
  assert.equal(store.task(task.id), null);
  assert.deepEqual(messagesOf(store).at(-1), { role: "event", kind: "cancelled", text: "Cancelled Dark mode switch in Settings", pending: false });
  await orchestrator.startNow(task.id);
  assert.equal(calls.sent.length, 0);

  await orchestrator.send("only for the iPad though");
  await until(() => prompts.length === 2);
  assert.match(prompts[1], /\(the developer cancelled the task "Dark mode switch in Settings" before it started\)\n<\/conversation>/);
  assert.match(
    prompts[1],
    /Cancelled before it started[^\n]*\n- Dark mode switch in Settings \| asked: dark mode on bankline settings \| briefed: Add a theme option to Settings\./,
  );
});

test("without a router model a task still starts at once and the conversation says what happened", async (t) => {
  const { orchestrator, store } = setup(t);
  const task = await orchestrator.send("rdfood: the order list paginates twice");
  await settled(orchestrator, task.id);
  assert.equal(store.task(task.id).state, "started");
  assert.deepEqual(
    messagesOf(store).map(({ role, kind }) => `${role}:${kind}`),
    ["user:text", "bot:text", "event:started"],
  );
});

test("a router model that can't answer still starts the task at once, and the reply says why it has no brief", async (t) => {
  const failing = async () => {
    throw new Error("no account is signed in");
  };
  const { orchestrator, store } = setup(t, { extraPorts: { routerCall: () => failing } });
  const task = await orchestrator.send("rdfood: the order list paginates twice");
  await settled(orchestrator, task.id);
  assert.equal(store.task(task.id).state, "started");
  const reply = messagesOf(store).find((message) => message.role === "bot");
  assert.match(reply.text, /^On it: .+\. Claude couldn't read it \(no account is signed in\), so I matched the Project by keywords\.$/);
});

test("a model that names the intent under another key still gets a question answered as chat", async () => {
  const { routeTask } = require("./router.cjs");
  const roles = normalizeOrchestratorSettings(null).roles;
  const call = async () => '```json\n{"type":"reply","project":null,"role":null,"reply":"Fix login is running.","prompt":null}\n```';
  const route = await routeTask({ prompt: "what's running?", projects: PROJECTS.map((project) => ({ ...project, hints: null })), roles, call });
  assert.equal(route.intent, "chat");
  assert.equal(route.reply, "Fix login is running.");
});

test("a briefed task waits the custom number of seconds the owner set", async (t) => {
  const { orchestrator, store } = setup(t, { reply: BRIEFED });
  orchestrator.saveSettings({ startDelaySeconds: 45 });
  const task = await orchestrator.send("dark mode on bankline settings");
  await until(() => store.task(task.id)?.state === "waiting");
  assert.equal(store.task(task.id).startAt, 1000 + 45_000);
});

test("with auto-start off a briefed task waits for Start now, through a restart", async (t) => {
  const { orchestrator, store, calls, ports, dir } = setup(t, { reply: BRIEFED });
  orchestrator.saveSettings({ autoStart: false });
  const task = await orchestrator.send("dark mode on bankline settings");
  await until(() => store.task(task.id)?.state === "waiting");
  assert.equal(store.task(task.id).startAt, null);
  const reloaded = createOrchestratorStore({ file: path.join(dir, "orchestrator.json") });
  assert.equal(reloaded.read().settings.autoStart, false);
  const restarted = createOrchestrator({ store: reloaded, ports, now: () => 1000 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.sent.length, 0, "nothing starts on its own after the restart");
  assert.equal(reloaded.task(task.id).state, "waiting");
  await restarted.startNow(task.id);
  assert.equal(reloaded.task(task.id).state, "started");
  assert.equal(calls.sent[0].body, BRIEFED.prompt);
});

test("a message that continues a task goes to that task's Chat instead of starting another", async (t) => {
  let reply = { ...BRIEFED, question: null };
  let root = "";
  const { orchestrator, store, calls, ports, dir } = setup(t, { reply: null, extraPorts: { uploadsRoot: () => root } });
  root = path.join(dir, "uploads");
  ports.routerCall = () => async () => JSON.stringify(reply);
  store.update((current) => ({ ...current, settings: { ...current.settings, startDelaySeconds: 0 } }));
  const first = await orchestrator.send("dark mode on bankline settings");
  await until(() => store.task(first.id)?.state === "started");
  reply = { intent: "followup", task: first.id, reply: "Passed it on.", project: null, prompt: null, summary: null, question: null, assumptions: [] };
  await orchestrator.send("also add it to the onboarding");
  await until(() => calls.sent.length === 2);
  assert.equal(store.read().tasks.length, 1, "no new task");
  assert.deepEqual(
    { sessionId: calls.sent[1].sessionId, body: calls.sent[1].body },
    { sessionId: store.task(first.id).sessionId, body: "also add it to the onboarding" },
  );
  await until(() => store.read().messages.at(-1)?.text === "Passed it on.");
  assert.equal(store.read().messages.at(-1).taskId, first.id);
  const video = path.join(root, "b2", "Clip.mp4");
  fs.mkdirSync(path.dirname(video), { recursive: true });
  fs.writeFileSync(video, "video");
  await orchestrator.send("this is the bug", { videos: [{ name: "Clip.mp4", path: video }] });
  await until(() => calls.sent.length === 3);
  assert.deepEqual(calls.sent[2].files, [video], "the task Chat gets the follow-up's video as a file");
  assert.equal(calls.sent[2].body, `this is the bug\n\nAttached videos:\n${video}`);
});

test("a reply never sends the owner to a link, even one the model took from the owner memory", async () => {
  const { routeTask } = require("./router.cjs");
  const roles = normalizeOrchestratorSettings(null).roles;
  const call = async () =>
    JSON.stringify({
      intent: "chat",
      reply: "Rest timer sound waits for your review. Check the rest in your inbox at https://inbox.ptf.dev. Nothing else is open.",
    });
  const route = await routeTask({ prompt: "anything to review?", projects: PROJECTS.map((project) => ({ ...project, hints: null })), roles, call });
  assert.equal(route.reply, "Rest timer sound waits for your review. Nothing else is open.");
});

test("a reply to a task's message goes to that task: it answers its question or reaches its Chat", async (t) => {
  const question = {
    text: "Should it follow the phone's setting?",
    options: [
      { label: "Yes", description: "" },
      { label: "No", description: "" },
    ],
  };
  const { orchestrator, store, calls } = setup(t, { reply: { ...BRIEFED, question } });
  store.update((current) => ({ ...current, settings: { ...current.settings, startDelaySeconds: 0 } }));
  const task = await orchestrator.send("dark mode on bankline settings");
  await until(() => store.task(task.id)?.state === "needs-answer");
  const brief = store.read().messages.find((message) => message.kind === "brief");
  await orchestrator.send("only light and dark please", { replyTo: brief.id });
  await until(() => store.task(task.id)?.state === "started");
  assert.equal(store.read().tasks.length, 1);
  assert.match(calls.sent[0].body, /Should it follow the phone's setting\? only light and dark please$/);
  const answer = store.read().messages.find((message) => message.kind === "answer");
  assert.deepEqual(answer.replyTo, { id: brief.id, text: BRIEFED.reply });
  await orchestrator.send("and add it to onboarding", { replyTo: brief.id });
  await until(() => calls.sent.length === 2);
  assert.equal(calls.sent[1].body, "and add it to onboarding");
  assert.equal(store.read().messages.at(-1).text, "Sent to Dark mode switch in Settings.");
  assert.equal(store.read().tasks.length, 1, "no new task");
});

test("a Chat replies to its own task after it moved to another computer, but not to a task beyond its Projects or mode", async (t) => {
  const { orchestrator, store } = setup(t, { reply: BRIEFED });
  const grant = { projectPaths: ["/p/rdfood"], permissionMode: "ask" };
  const task = await orchestrator.send("dark mode on bankline settings", {}, grant);
  await until(() => store.task(task.id)?.state === "waiting");
  store.updateTask(task.id, () => ({ projectPath: "/other/rdfood", remoteComputerId: "studio", remoteTaskId: "t9" }));
  const brief = store.read().messages.find((message) => message.kind === "brief");
  const refused = /only the owner can reply/;
  const reply = (text, from) =>
    orchestrator.send(text, { replyTo: brief.id }, from).then(
      () => null,
      (error) => error.message,
    );
  assert.doesNotMatch((await reply("only light and dark please", grant)) ?? "", refused);
  assert.match((await reply("and ship it", { projectPaths: ["/p/gym"], permissionMode: "ask" })) ?? "", refused);
  store.updateTask(task.id, () => ({ executionGrant: null }));
  assert.match((await reply("and ship it", grant)) ?? "", refused, "a moved task with no grant of its own can't be matched to this Chat's Projects");
});

test("a follow-up the router sends to a task that hasn't started joins its prompt instead of failing", async (t) => {
  let reply = BRIEFED;
  const { orchestrator, store, ports } = setup(t, { reply: null });
  ports.routerCall = () => async () => JSON.stringify(reply);
  const first = await orchestrator.send("dark mode on bankline settings");
  await until(() => store.task(first.id)?.state === "waiting");
  reply = { intent: "followup", task: first.id, reply: "Passed it on.", project: null, prompt: null, summary: null, question: null, assumptions: [] };
  await orchestrator.send("use 2 spaces");
  await until(() => store.read().messages.at(-1)?.text?.startsWith("Added that to"));
  assert.match(store.task(first.id).prompt, /use 2 spaces$/);
  assert.equal(store.read().messages.filter((message) => message.text === "use 2 spaces").length, 1, "the owner's message shows once");
});

test("photos sent with a follow-up reach the task's Chat, whether it started or still waits", async (t) => {
  let reply = { ...BRIEFED, question: null };
  const { orchestrator, store, calls, ports } = setup(t, { reply: null });
  ports.routerCall = () => async () => JSON.stringify(reply);
  store.update((current) => ({ ...current, settings: { ...current.settings, startDelaySeconds: 0 } }));
  const first = await orchestrator.send("dark mode on bankline settings");
  await until(() => store.task(first.id)?.state === "started");
  reply = { intent: "followup", task: first.id, reply: "Passed it on.", project: null, prompt: null, summary: null, question: null, assumptions: [] };
  const screen = { id: "a", name: "Screen.png", dataUrl: PNG };
  await orchestrator.send("still broken, see", { images: [screen] });
  await until(() => calls.sent.length === 2);
  assert.equal(store.read().tasks.length, 1, "no new task");
  assert.deepEqual(calls.sent[1].images, [screen], "the started task's Chat gets the photos with the words");

  store.update((current) => ({ ...current, settings: { ...current.settings, autoStart: false } }));
  reply = BRIEFED;
  const waiting = await orchestrator.send("dark mode on the onboarding", { images: [screen] });
  await until(() => store.task(waiting.id)?.state === "waiting");
  reply = { intent: "followup", task: waiting.id, reply: "Passed it on.", project: null, prompt: null, summary: null, question: null, assumptions: [] };
  const more = { id: "b", name: "More.png", dataUrl: PNG };
  await orchestrator.send("and this one", { images: [more] });
  await until(() => store.read().messages.at(-1)?.text?.startsWith("Added that to"));
  assert.equal(store.task(waiting.id).images, 2);
  await orchestrator.startNow(waiting.id);
  assert.deepEqual(calls.sent.at(-1).images, [screen, more], "the waiting task starts with its own photos and the follow-up's");

  reply = BRIEFED;
  const shots = Array.from({ length: 9 }, (_, index) => ({ id: `s${index}`, name: `Shot ${index}.png`, dataUrl: PNG }));
  const full = await orchestrator.send("dark mode on billing", { images: shots });
  await until(() => store.task(full.id)?.state === "waiting");
  reply = { intent: "followup", task: full.id, reply: "Passed it on.", project: null, prompt: null, summary: null, question: null, assumptions: [] };
  const over = await orchestrator.send("and these", { images: [screen, more] });
  await settled(orchestrator, over.id);
  assert.equal(store.task(full.id).images, 9, "a follow-up that would pass the photo cap leaves the waiting task as it was");
  assert.equal(store.task(over.id)?.images, 2, "and starts a task of its own that keeps every photo");

  reply = BRIEFED;
  const lost = await orchestrator.send("dark mode on reports", { images: [screen] });
  await until(() => store.task(lost.id)?.state === "waiting");
  ports.images.drop(lost.id);
  reply = { intent: "followup", task: lost.id, reply: "Passed it on.", project: null, prompt: null, summary: null, question: null, assumptions: [] };
  await orchestrator.send("plus this", { images: [more] });
  await until(() => store.read().messages.at(-1)?.text?.startsWith("I couldn't add that"));
  assert.match(store.read().messages.at(-1).text, /images are gone/, "a task whose photos are gone says so instead of starting with only the new ones");
  assert.equal(ports.images.load(lost.id), null);

  const sentBefore = calls.sent.length;
  store.update((current) => ({ ...current, settings: { ...current.settings, whenUnsure: "guess" } }));
  const route = ports.routerCall;
  ports.routerCall = () => async () => {
    store.updateTask(first.id, () => ({ projectPath: "/p/elsewhere", sessionId: "rerouted" }));
    return JSON.stringify({
      intent: "followup",
      task: first.id,
      reply: "Passed it on.",
      project: null,
      prompt: null,
      summary: null,
      question: null,
      assumptions: [],
    });
  };
  const late = await orchestrator.send("one more", { images: [screen] });
  await settled(orchestrator, late.id);
  assert.equal(store.task(late.id)?.state, "needs-project", "a follow-up to a task rerouted while the router thought waits for the owner to pick a Project");
  assert.equal(store.task(late.id).images, 1);
  assert.match(store.read().messages.at(-1).text, /moved while I read this/);
  assert.equal(calls.sent.length, sentBefore, "and nothing reaches the rerouted task's new Chat");
  const { projectPath, sessionId } = store.task(first.id);
  store.updateTask(first.id, () => ({ remoteComputerId: "studio", remoteTaskId: "t8" }));
  ports.routerCall = () => async () => {
    store.updateTask(first.id, () => ({ remoteComputerId: null, remoteTaskId: null, projectPath, sessionId }));
    return JSON.stringify({
      intent: "followup",
      task: first.id,
      reply: "Passed it on.",
      project: null,
      prompt: null,
      summary: null,
      question: null,
      assumptions: [],
    });
  };
  const home = await orchestrator.send("and here", { images: [screen] });
  await settled(orchestrator, home.id);
  assert.equal(
    store.task(home.id)?.state,
    "needs-project",
    "a task moved here from another computer counts as moved, even with the same Project and Chat number",
  );
  assert.equal(calls.sent.length, sentBefore);
  const followUp = { intent: "followup", task: first.id, reply: "Passed it on.", project: null, prompt: null, summary: null, question: null, assumptions: [] };
  for (const [change, why] of [
    [{ remoteComputerId: "studio" }, "a task moved from here to another computer with the same Project and Chat number counts as moved"],
    [{ role: "research" }, "a task rerouted to another role in the same Project counts as moved"],
  ]) {
    store.updateTask(first.id, () => ({ remoteComputerId: null, remoteTaskId: null, role: "build" }));
    ports.routerCall = () => async () => {
      store.updateTask(first.id, () => change);
      return JSON.stringify(followUp);
    };
    const next = await orchestrator.send("this one too", { images: [screen] });
    await settled(orchestrator, next.id);
    assert.equal(store.task(next.id)?.state, "needs-project", why);
    assert.equal(calls.sent.length, sentBefore);
  }
  ports.routerCall = route;

  store.updateTask(first.id, () => ({ remoteComputerId: "studio", remoteTaskId: "t9" }));
  reply = { intent: "followup", task: first.id, reply: "Passed it on.", project: null, prompt: null, summary: null, question: null, assumptions: [] };
  const elsewhere = await orchestrator.send("this too", { images: [screen] });
  await settled(orchestrator, elsewhere.id);
  assert.equal(store.task(elsewhere.id)?.images, 1, "photos for a task on another computer start a new task that keeps them");
});

test("a follow-up waits for the owner when its task was rerouted, even to the same Project and role, while Angelo decided", async (t) => {
  let reply = BRIEFED;
  const { orchestrator, store, calls, ports } = setup(t, { reply: null });
  ports.routerCall = () => async () => (typeof reply === "function" ? reply() : JSON.stringify(reply));
  store.update((current) => ({ ...current, settings: { ...current.settings, startDelaySeconds: 0, autoStart: false, whenUnsure: "guess" } }));
  const waiting = await orchestrator.send("dark mode on the onboarding");
  await until(() => store.task(waiting.id)?.state === "waiting");
  const before = calls.sent.length;
  reply = async () => {
    await orchestrator.reroute(waiting.id, { role: store.task(waiting.id).role });
    await until(() => store.task(waiting.id)?.state === "started");
    return JSON.stringify({
      intent: "followup",
      task: waiting.id,
      reply: "Passed it on.",
      project: null,
      prompt: null,
      summary: null,
      question: null,
      assumptions: [],
    });
  };
  const late = await orchestrator.send("and this", { images: [{ id: "a", name: "Screen.png", dataUrl: PNG }] });
  await settled(orchestrator, late.id);
  assert.equal(store.task(late.id)?.state, "needs-project", "the rerouted task's first Chat is not the one the owner sent this to");
  assert.equal(calls.sent.slice(before).filter((request) => request.images?.length).length, 0, "no photos reach it");
});

test("a follow-up whose photos are gone while Angelo decided says so instead of sending only its words", async (t) => {
  let reply = { ...BRIEFED, question: null };
  const { orchestrator, store, calls, ports } = setup(t, { reply: null });
  ports.routerCall = () => async () => (typeof reply === "function" ? reply() : JSON.stringify(reply));
  store.update((current) => ({ ...current, settings: { ...current.settings, startDelaySeconds: 0 } }));
  const first = await orchestrator.send("dark mode on bankline settings");
  await until(() => store.task(first.id)?.state === "started");
  const before = calls.sent.length;
  reply = () => {
    ports.images.drop(store.read().tasks.find((task) => task.state === "routing").id);
    return JSON.stringify({
      intent: "followup",
      task: first.id,
      reply: "Passed it on.",
      project: null,
      prompt: null,
      summary: null,
      question: null,
      assumptions: [],
    });
  };
  const late = await orchestrator.send("still broken, see", { images: [{ id: "a", name: "Screen.png", dataUrl: PNG }] });
  await until(() => store.task(late.id)?.state === "failed");
  assert.match(store.task(late.id).error, /images are gone/);
  assert.equal(calls.sent.length, before, "the started task gets nothing, not the words without their photos");
});

const followUpTo = (taskId) =>
  JSON.stringify({ intent: "followup", task: taskId, reply: "Passed it on.", project: null, prompt: null, summary: null, question: null, assumptions: [] });

test("a follow-up waits for the owner when its task is still being rerouted as Angelo decides", async (t) => {
  let reply = { ...BRIEFED, question: null };
  const { orchestrator, store, calls, ports } = setup(t, { reply: null });
  ports.routerCall = () => async () => (typeof reply === "function" ? reply() : JSON.stringify(reply));
  store.update((current) => ({ ...current, settings: { ...current.settings, startDelaySeconds: 0, whenUnsure: "guess" } }));
  const first = await orchestrator.send("dark mode on bankline settings");
  await until(() => store.task(first.id)?.state === "started");
  const before = calls.sent.length;
  let release;
  ports.stop = () => new Promise((resolve) => (release = resolve));
  const moving = orchestrator.reroute(first.id, { role: "security" });
  await until(() => release);
  reply = () => followUpTo(first.id);
  const late = await orchestrator.send("still broken, see", { images: [{ id: "a", name: "Screen.png", dataUrl: PNG }] });
  await settled(orchestrator, late.id);
  assert.equal(store.task(late.id)?.state, "needs-project", "the Chat it would reach is on its way out");
  assert.equal(calls.sent.slice(before).filter((request) => request.images?.length).length, 0, "no photos reach it");
  release();
  await moving;
});

test("a photo follow-up whose words its waiting task can't keep starts a task of its own", async (t) => {
  let reply = BRIEFED;
  const { orchestrator, store, ports } = setup(t, { reply: null });
  ports.routerCall = () => async () => (typeof reply === "function" ? reply() : JSON.stringify(reply));
  store.update((current) => ({ ...current, settings: { ...current.settings, startDelaySeconds: 0, autoStart: false, whenUnsure: "guess" } }));
  const waiting = await orchestrator.send("dark mode on the onboarding");
  await until(() => store.task(waiting.id)?.state === "waiting");
  store.updateTask(waiting.id, () => ({ prompt: "x".repeat(19_990) }));
  reply = () => followUpTo(waiting.id);
  const late = await orchestrator.send("and match this screen", { images: [{ id: "a", name: "Screen.png", dataUrl: PNG }] });
  await settled(orchestrator, late.id);
  assert.equal(store.task(waiting.id).images, 0, "the waiting task gets no photos it has no words for");
  assert.equal(store.task(late.id)?.images, 1);
  assert.match(store.task(late.id).prompt, /match this screen/);
});

test("a photo follow-up whose answer its asking task can't keep starts a task of its own", async (t) => {
  const question = {
    text: "Which screen?",
    options: [
      { label: "Settings", description: "" },
      { label: "Profile", description: "" },
    ],
  };
  let reply = { ...BRIEFED, question };
  const { orchestrator, store, ports } = setup(t, { reply: null });
  ports.routerCall = () => async () => (typeof reply === "function" ? reply() : JSON.stringify(reply));
  store.update((current) => ({ ...current, settings: { ...current.settings, startDelaySeconds: 0, whenUnsure: "guess" } }));
  const asking = await orchestrator.send("dark mode on bankline settings");
  await until(() => store.task(asking.id)?.state === "needs-answer");
  store.updateTask(asking.id, () => ({ prompt: "x".repeat(19_970) }));
  reply = () => followUpTo(asking.id);
  const late = await orchestrator.send("use the blue screen", { images: [{ id: "a", name: "Screen.png", dataUrl: PNG }] });
  await settled(orchestrator, late.id);
  assert.equal(store.task(asking.id).state, "needs-answer", "an answer cut short doesn't answer the question");
  assert.equal(store.task(asking.id).images, 0);
  assert.equal(store.task(late.id)?.images, 1);
});

test("a follow-up's photos join a waiting task only with its words, and a write that fails says so", async (t) => {
  let reply = BRIEFED;
  const { orchestrator, store, ports } = setup(t, { reply: null });
  ports.routerCall = () => async () => (typeof reply === "function" ? reply() : JSON.stringify(reply));
  store.update((current) => ({ ...current, settings: { ...current.settings, startDelaySeconds: 0, autoStart: false, whenUnsure: "guess" } }));
  const waiting = await orchestrator.send("dark mode on the onboarding");
  await until(() => store.task(waiting.id)?.state === "waiting");
  const prompt = store.task(waiting.id).prompt;
  const update = store.updateTask;
  reply = () => {
    store.updateTask = (id, change) => {
      if (id !== waiting.id || !("prompt" in change(store.task(id)))) return update(id, change);
      store.updateTask = update;
      throw new Error("disk full");
    };
    return followUpTo(waiting.id);
  };
  await orchestrator.send("and match this screen", { images: [{ id: "a", name: "Screen.png", dataUrl: PNG }] });
  await until(() => store.read().messages.at(-1)?.text?.startsWith("I couldn't add that to"));
  assert.match(store.read().messages.at(-1).text, /disk full/);
  assert.equal(store.task(waiting.id).prompt, prompt);
  assert.equal(store.task(waiting.id).images, 0);
  assert.equal(ports.images.load(waiting.id), null, "its photos don't stay behind without their words");
});

test("a follow-up's photos its task can't record are taken back, so sending them again adds them once", (t) => {
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "milagre-join-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const port = createTaskImages({ dir });
  const first = { id: "a", name: "A.png", dataUrl: PNG };
  const failing = (task) => ({
    task: () => task,
    updateTask: () => {
      throw new Error("disk full");
    },
  });
  port.save("kept", [first]);
  assert.throws(() => joinImages(port, failing({ id: "kept", images: 1 }), "kept", [{ ...first, id: "b" }]), /disk full/);
  assert.deepEqual(port.load("kept"), [first]);
  assert.throws(() => joinImages(port, failing({ id: "empty", images: 0 }), "empty", [first]), /disk full/);
  assert.equal(port.load("empty"), null);
});

test("a reroute whose count can't be saved lets a later reroute through", async (t) => {
  const { orchestrator, store, calls } = setup(t);
  const task = await orchestrator.send("fix happiergym timer");
  await settled(orchestrator, task.id);
  const update = store.updateTask;
  store.updateTask = () => {
    store.updateTask = update;
    throw new Error("disk full");
  };
  await assert.rejects(orchestrator.reroute(task.id, { role: "security" }), /disk full/);
  await orchestrator.reroute(task.id, { role: "security" });
  await until(() => calls.sent.length === 2);
  assert.equal(store.task(task.id).role, "security");
});

test("photos reach the Project's own Chat when Angelo runs the message there", async (t) => {
  const call = async () => JSON.stringify({ intent: "run", reply: "Running it in rdfood.", project: "/p/rdfood" });
  const sent = [];
  const { orchestrator, store } = setup(t, {
    extraPorts: { routerCall: () => call, chatExists: async () => false, send: async (request) => sent.push(request), replyAfter: async () => null },
  });
  const screen = { id: "a", name: "Screen.png", dataUrl: PNG };
  await orchestrator.send("run this in @project:rdfood", { images: [screen] });
  await until(() => sent.length === 1);
  assert.deepEqual(sent[0].images, [screen]);

  const unnamed = await orchestrator.send("run this in rdfood", { images: [screen] });
  await settled(orchestrator, unnamed.id);
  await until(() => store.task(unnamed.id)?.state === "started");
  assert.equal(sent.filter((request) => request.worktreeId === "main").length, 1, "photos reach a Project's runner only when the owner named that Project");
  assert.deepEqual(
    sent.filter((request) => request.worktreeId !== "main").map((request) => request.images),
    [[screen]],
    "a photo message the router would run in a Project the owner didn't name becomes a task, whose own Chat gets them",
  );
});

test("a task whose start fails says so in the conversation", async (t) => {
  const { orchestrator, store } = setup(t, {
    reply: { project: "/p/happiergym", role: "build", title: "Fix the rest timer", reason: "Mentions the gym app", confidence: 0.9 },
    extraPorts: {
      emptyChat: async () => {
        throw new Error("disk full");
      },
    },
  });
  const task = await orchestrator.send("the rest timer skips when locked");
  await until(() => store.read().messages.some((message) => message.kind === "failed"));
  assert.equal(store.task(task.id).state, "failed");
  assert.match(store.read().messages.find((message) => message.kind === "failed").text, /disk full/);
});

test("a new turn in the retained Chat clears a failed first send on its task", async (t) => {
  const { orchestrator, store, ports } = setup(t, {
    reply: { project: "/p/happiergym", role: "build", title: "Fix the rest timer", confidence: 0.9 },
    extraPorts: {
      send: async () => {
        throw new Error("First send failed");
      },
    },
  });
  const task = await orchestrator.send("the rest timer skips when locked");
  await until(() => store.task(task.id)?.state === "failed");
  const failed = store.task(task.id);
  assert.equal(failed.sessionId, 7);
  assert.match(failed.error, /First send failed/);
  orchestrator.observe(ports.chatKey(failed.projectPath, 8), { type: "turn-started" });
  assert.equal(store.task(task.id).state, "failed");
  const key = ports.chatKey(failed.projectPath, failed.sessionId);
  orchestrator.observe(key, { type: "turn-started" });
  assert.equal(store.task(task.id).state, "started");
  assert.equal(store.task(task.id).error, null);
  orchestrator.observe(key, { type: "turn-completed" });
  assert.equal(store.task(task.id).state, "started");
  assert.equal(store.task(task.id).sessionId, failed.sessionId);
});

test("warming a call reads Projects and the routed tasks' statuses ahead, and starts the router's model", async (t) => {
  let projectReads = 0;
  const statusReads = [];
  const prepared = [];
  let readsAtRoute = null;
  const ahead = [];
  const call = async () => {
    readsAtRoute = { projects: projectReads, statuses: statusReads.length };
    return JSON.stringify({ intent: "chat", reply: "Two need you." });
  };
  call.prepare = (system) => prepared.push(system);
  const { orchestrator, store } = setup(t, {
    extraPorts: {
      routerCall: () => call,
      projects: async () => {
        projectReads += 1;
        return PROJECTS;
      },
      taskStatus: (task) => (statusReads.push(task.id), "working"),
      speakAhead: (lines, voices) => ahead.push({ lines, voices }),
    },
  });
  const tasks = Array.from({ length: 25 }, (_, index) => ({
    id: `t${index}`,
    prompt: `Task ${index}`,
    title: `Task ${index}`,
    state: "started",
    projectPath: "/p/milagre",
    sessionId: index,
  }));
  store.update((current) => ({ ...current, tasks }));
  orchestrator.warmCall({ voices: { en: "af_heart", pt: "pf_dora", speed: 1.1, language: "en", extra: "x".repeat(500) } });
  assert.equal(prepared.length, 1);
  assert.match(prepared[0], /assistant in Milagre/);
  await until(() => statusReads.length === 20);
  assert.deepEqual(
    statusReads,
    tasks.slice(-20).map((task) => task.id),
  );

  const task = await orchestrator.send("what needs me?", { call: "call-1", sentAs: "sending-3" });
  assert.equal(store.read().messages.find((message) => message.text === "what needs me?")?.sentAs, "sending-3", "the phone finds its message again");
  await settled(orchestrator, task.id);
  assert.deepEqual(readsAtRoute, { projects: 1, statuses: 20 }, "the route used what warming read");
  assert.ok(store.read().messages.some((message) => message.text === "Two need you."));
  assert.deepEqual(
    ahead,
    [{ lines: ["Two need you."], voices: { en: "af_heart", pt: "pf_dora", speed: 1.1, language: "en" } }],
    "the host starts the reply's voice",
  );
});

test("typing to Angelo starts the router's model but reads no task statuses ahead", async (t) => {
  const statusReads = [];
  const prepared = [];
  const call = async () => JSON.stringify({ intent: "chat", reply: "Hi." });
  call.prepare = (system) => prepared.push(system);
  const { orchestrator, store } = setup(t, {
    extraPorts: { routerCall: () => call, taskStatus: (task) => (statusReads.push(task.id), "working") },
  });
  store.update((current) => ({ ...current, tasks: [{ id: "t1", prompt: "x", title: "x", state: "started", projectPath: "/p/milagre", sessionId: 1 }] }));
  orchestrator.warmCall({ routerOnly: true });
  assert.equal(prepared.length, 1);
  await new Promise(setImmediate);
  assert.deepEqual(statusReads, []);
  const task = await orchestrator.send("what needs me?");
  await settled(orchestrator, task.id);
  assert.deepEqual(statusReads, ["t1"], "the route reads statuses when the message is sent");
});

test("on a call the host starts the voice on the reply's first clause, then says only the rest", async (t) => {
  const ahead = [];
  const reply = "You have two meetings tomorrow, the design review at 10.";
  const call = async (request) => {
    request.onText?.(`{"intent":"chat","reply":"${reply.slice(0, 40)}`);
    request.onText?.(`{"intent":"chat","reply":"${reply}"`);
    return JSON.stringify({ intent: "chat", reply });
  };
  const { orchestrator } = setup(t, { extraPorts: { routerCall: () => call, speakAhead: (lines) => ahead.push(lines) } });
  orchestrator.warmCall({ voices: { en: "af_heart", pt: "pf_dora", speed: 1, language: "en" } });
  const task = await orchestrator.send("what's tomorrow?", { call: "call-1" });
  await settled(orchestrator, task.id);
  assert.deepEqual(ahead, [["You have two meetings tomorrow,"], ["the design review at 10."]]);
});

test("a question that needs a look elsewhere goes to the Orchestrator's own Chat, which answers it without a task", async (t) => {
  const prompts = [];
  const call = async (request) => {
    prompts.push(request.prompt);
    return JSON.stringify({ intent: "assist", reply: "Checking your calendar." });
  };
  const sent = [];
  const { orchestrator, store, calls } = setup(t, {
    extraPorts: {
      routerCall: () => call,
      chatsHome: async () => "/home/chats",
      chatExists: async () => false,
      serviceNames: async () => ["Google Calendar", "Slack"],
      send: async (request) => sent.push(request),
      replyAfter: async () => ({ outcome: "completed", text: "Two meetings, the first at 10." }),
    },
  });
  const task = await orchestrator.send("what's on my calendar today?", { call: "call-1", permissionMode: "auto" });
  await until(() => sent.length === 1);
  assert.match(prompts[0], /Services your assistant Chat can use: Google Calendar, Slack\./);
  assert.equal(store.task(task.id), null, "no task is started");
  assert.equal(calls.emptyChats[0].projectPath, "/home/chats");
  assert.equal(sent[0].clientMessageId, store.read().messages.find((message) => message.role === "user").id);
  const said = store.read().messages.find((message) => message.role === "user");
  assert.equal(said.pending, true);
  orchestrator.observe("/home/chats#7", { type: "turn-completed" });
  await until(() => store.read().messages.some((message) => message.answers === said.id));
  assert.equal(store.read().messages.find((message) => message.answers === said.id).text, "Two meetings, the first at 10.");
});

test("a request to run something runs in that Project's own Chat, under its rules, without a task", async (t) => {
  const call = async () => JSON.stringify({ intent: "run", reply: "Running the tests in rdfood.", project: "/p/rdfood" });
  const sent = [];
  const { orchestrator, store, calls } = setup(t, {
    extraPorts: {
      routerCall: () => call,
      chatExists: async () => false,
      send: async (request) => sent.push(request),
      replyAfter: async () => ({ outcome: "completed", text: "All 212 tests passed." }),
    },
  });
  const task = await orchestrator.send("run the tests in rdfood", { permissionMode: "auto" });
  await until(() => sent.length === 1);
  assert.equal(store.task(task.id), null, "no task is started");
  assert.equal(store.read().tasks.length, 0);
  assert.equal(calls.emptyChats[0].projectPath, "/p/rdfood");
  assert.deepEqual(store.read().runners, { "/p/rdfood": { projectPath: "/p/rdfood", sessionId: 7 } });
  assert.equal(sent[0].projectPath, "/p/rdfood");
  assert.equal(sent[0].permissionMode, "auto");
  assert.match(sent[0].prompt, /CLAUDE\.md, AGENTS\.md/);
  const said = store.read().messages.find((message) => message.role === "user");
  assert.equal(said.status, "Running the tests in rdfood…");
  orchestrator.observe("/p/rdfood#7", { type: "turn-completed" });
  await until(() => store.read().messages.some((message) => message.answers === said.id));
  assert.equal(store.read().messages.find((message) => message.answers === said.id).text, "All 212 tests passed.");
});

test("a read-only question about merged PRs with no Project is answered in Angelo's own Chat, with no task and no Worktree", async (t) => {
  const call = async () => JSON.stringify({ intent: "run", reply: "Checking what merged in the last 24 hours.", project: null });
  const sent = [];
  let worktrees = 0;
  const { orchestrator, store, calls } = setup(t, {
    extraPorts: {
      routerCall: () => call,
      chatsHome: async () => "/home/chats",
      chatExists: async () => false,
      createWorktree: async () => `wt-${(worktrees += 1)}`,
      send: async (request) => sent.push(request),
      replyAfter: async () => ({ outcome: "completed", text: "Four PRs merged in the last 24 hours." }),
    },
  });
  const task = await orchestrator.send("list all PRs merged in the last 24 hours", { call: "call-1", permissionMode: "auto" });
  await until(() => sent.length === 1);
  assert.equal(store.task(task.id), null, "no task is started");
  assert.equal(store.read().tasks.length, 0);
  assert.equal(worktrees, 0, "no Worktree is made");
  assert.equal(calls.emptyChats[0].projectPath, "/home/chats");
  assert.equal(calls.emptyChats[0].options.orchestrator.hidden, true);
  const said = store.read().messages.find((message) => message.role === "user");
  orchestrator.observe("/home/chats#7", { type: "turn-completed" });
  await until(() => store.read().messages.some((message) => message.answers === said.id));
  assert.equal(store.read().messages.find((message) => message.answers === said.id).text, "Four PRs merged in the last 24 hours.");
});

test("an ambiguous merged-PR question is answered with a choice between the PRs of Angelo's tasks and all PRs", async (t) => {
  const call = async () =>
    JSON.stringify({
      intent: "chat",
      reply: "Do you mean the PRs from tasks I started, or every PR in your Projects?",
      tasks: [],
      question: {
        text: "Which PRs?",
        options: [
          { label: "Tasks you started", description: "Only PRs from the tasks I started." },
          { label: "All PRs", description: "Every PR merged in your Projects." },
        ],
      },
    });
  const { orchestrator, store } = setup(t, { extraPorts: { routerCall: () => call } });
  const sent = await orchestrator.send("what was merged in the last 24 hours?");
  await settled(orchestrator, sent.id);
  assert.equal(store.read().tasks.length, 0);
  const reply = store.read().messages.find((message) => message.role === "bot");
  assert.equal(reply.text, "Do you mean the PRs from tasks I started, or every PR in your Projects?");
  assert.deepEqual(reply.choices, ["Tasks you started", "All PRs"]);
});

test("when the router is unavailable, a merged-PR question and its selected scope create no Worktree", async (t) => {
  const sent = [];
  const createWorktree = t.mock.fn(async () => "wt-unexpected");
  const { orchestrator, store } = setup(t, {
    extraPorts: {
      routerCall: () => async () => {
        throw new Error("Signed out");
      },
      createWorktree,
      chatsHome: async () => "/home/chats",
      chatExists: async () => false,
      send: async (request) => sent.push(request),
      replyAfter: async () => ({ outcome: "completed", text: "No PRs merged in that window." }),
    },
  });
  const ask = await orchestrator.send("Which pull requests were merged in @project:happiergym in the last 24 hours?");
  await settled(orchestrator, ask.id);
  const question = store.read().messages.find((message) => message.role === "bot");
  assert.deepEqual(question.choices, ["PRs from Angelo's tasks", "All PRs"]);
  for (let i = 0; i < 24; i++) store.addMessage({ role: "bot", text: "Another task finished.", at: 1001 + i });
  store.addMessage({ role: "user", text: "Scheduled cleanup", routine: { routineId: "cleanup", name: "Cleanup" } });
  await orchestrator.send("All PRs.", { call: "call-1" });
  await assert.rejects(orchestrator.send(question.choices[1], { replyTo: question.id }), /no longer open/);
  assert.equal(store.read().messages.findLast((message) => message.role === "user").replyTo.id, question.id);
  await until(() => sent.length === 1);
  orchestrator.observe("/home/chats#7", { type: "turn-completed" });
  await until(() => store.read().messages.at(-1).text === "No PRs merged in that window.");
  assert.match(sent[0].body, /@project:happiergym in the last 24 hours\?\nSelected scope: All PRs/);
  assert.match(sent[0].prompt, /only in happiergym \(\/p\/happiergym\)/);
  assert.match(sent[0].prompt, /AGENTS\.md.*approval/);
  assert.doesNotMatch(sent[0].prompt, /\/p\/rdfood/);
  assert.equal(store.read().assistant.projectPath, "/home/chats");
  assert.equal(store.read().tasks.length, 0);
  assert.equal(createWorktree.mock.callCount(), 0);
});

test("retrying a scope choice keeps the earlier PR question, its time refinement and its message", async (t) => {
  const { store, orchestrator, ports, calls, dir } = setup(t, {
    extraPorts: {
      chatsHome: async () => "/home/chats",
      chatExists: async () => false,
      replyAfter: async () => ({ outcome: "completed", text: "Two PRs merged." }),
    },
  });
  const ask = store.addMessage({ role: "user", text: "Which PRs merged in @project:happiergym?", at: 0 });
  store.addMessage({ role: "user", text: "Scheduled cleanup", routine: { routineId: "cleanup", name: "Cleanup" }, at: 1 });
  store.addMessage({ role: "bot", text: "Which time window?", answers: ask.id, at: 2 });
  const window = store.addMessage({ role: "user", text: "In the last 24 hours.", at: 3 });
  const scope = store.addMessage({ role: "bot", text: "Which PRs?", choices: ["All PRs", "PRs from my tasks"], answers: window.id, at: 4 });
  const projects = ports.projects;
  ports.projects = async () => {
    throw new Error("Projects unavailable");
  };
  const choice = await orchestrator.send("All PRs", { replyTo: scope.id });
  await until(() => store.task(choice.id)?.state === "failed");
  const persisted = createOrchestratorStore({ file: path.join(dir, "orchestrator.json"), emit() {} });
  assert.equal(persisted.task(choice.id).scopeQuestion, ask.text + "\n" + window.text);
  const selected = store.read().messages.find((message) => message.taskId === choice.id && message.role === "user");
  const selectedMessage = () => store.read().messages.find((message) => message.id === selected.id);
  assert.equal(selectedMessage().pending, false);
  ports.projects = projects;
  ports.chatExists = async () => true;
  const send = ports.send;
  const attempts = [];
  ports.send = async (request) => {
    attempts.push(request.clientMessageId);
    assert.equal(store.task(choice.id).state, "routing");
    assert.equal(selectedMessage().pending, true);
    if (attempts.length === 1) throw new Error("Queue unavailable");
    return send(request);
  };
  await orchestrator.reroute(choice.id);
  await until(() => store.task(choice.id)?.error === "Queue unavailable");
  assert.equal(createOrchestratorStore({ file: path.join(dir, "orchestrator.json") }).task(choice.id).scopeProjectPath, "/p/happiergym");
  ports.projects = async () => [{ path: "/replacement", name: "happiergym" }];
  await orchestrator.reroute(choice.id);
  await until(() => store.task(choice.id)?.error?.includes("selected Project is unavailable"));
  assert.deepEqual(attempts, [selected.id]);
  ports.projects = projects;
  assert.equal(selectedMessage().pending, false);
  await orchestrator.reroute(choice.id);
  await until(() => calls.sent.length === 1);
  assert.equal(store.task(choice.id).state, "routing");
  assert.deepEqual(attempts, [selected.id, selected.id]);
  assert.equal(calls.sent[0].body, ask.text + "\n" + window.text + "\nSelected scope: All PRs");
  assert.equal(calls.sent[0].projectPath, "/home/chats");
  assert.equal(selectedMessage().pending, true);
  orchestrator.observe("/home/chats#7", { type: "turn-completed" });
  await until(() => !store.task(choice.id));
  assert.equal(selectedMessage().pending, false);
  assert.equal(store.read().messages.at(-1).text, "Two PRs merged.");
});

test("a fresh scope lookup survives a restart after Chat accepts it and delivers its final answer", async (t) => {
  const { replyAfter } = require("../linked-tools.cjs");
  const { applyAgentEvent, chatKey, recordAnswers, startRun } = require("@milagre/shared/agent-runs");
  for (const finalText of ["Two PRs merged.", ""])
    await t.test(finalText || "the turn finished without more text", async (t) => {
      const transcript = [];
      const accepted = t.mock.fn(async (request) => {
        const duplicate = transcript.some((message) => message.clientMessageId === request.clientMessageId);
        if (!duplicate) transcript.push({ session_id: request.sessionId, role: "user", clientMessageId: request.clientMessageId });
        return { sessionId: request.sessionId, duplicate };
      });
      const { orchestrator, store, ports, dir } = setup(t, {
        extraPorts: {
          chatsHome: async () => "/home/chats",
          chatExists: async () => true,
          send: accepted,
          replyAfter: async ({ sessionId }, id) => replyAfter(transcript, sessionId, id),
        },
      });
      const ask = store.addMessage({ role: "user", text: "Which PRs merged today in @project:happiergym?" });
      const scope = store.addMessage({ role: "bot", answers: ask.id, text: "Which scope?", choices: ["All PRs", "PRs from my tasks"] });
      const task = await orchestrator.send("All PRs", { replyTo: scope.id });
      await until(() => accepted.mock.callCount() === 1);
      const { sessionId, clientMessageId } = accepted.mock.calls[0].arguments[0];
      const reopened = createOrchestratorStore({ file: path.join(dir, "orchestrator.json") });
      const restarted = createOrchestrator({ store: reopened, ports });
      assert.equal(reopened.task(task.id)?.state, "failed");
      assert.equal(reopened.read().messages.find((message) => message.id === clientMessageId).pending, false);
      const home = "/home/chats";
      const key = chatKey(home, sessionId);
      const state = { next_id: 2, sessions: { [sessionId]: { id: sessionId } }, messages: [...transcript] };
      const asked = applyAgentEvent(state, startRun({}, key, "test-model"), home, key, { type: "text-delta", text: "Which repository?" });
      const answered = recordAnswers(asked.state, asked.runs, home, key, "Milagre", []);
      const final = applyAgentEvent(answered.state, answered.runs, home, key, { type: "text-delta", text: finalText });
      const done = applyAgentEvent(final.state, final.runs, home, key, { type: "turn-completed" });
      transcript.push(
        ...done.state.messages.slice(transcript.length),
        { session_id: sessionId, role: "user", body: "Something else" },
        { session_id: sessionId, role: "assistant", outcome: "completed", body: "Another answer." },
      );
      if (finalText) {
        ports.projects = async () => [];
        ports.sendStatus = async (path, id) => (path === home && id === clientMessageId ? { sessionId } : null);
      }
      await restarted.reroute(task.id);
      await until(() => !reopened.task(task.id));
      assert.equal(accepted.mock.callCount(), finalText ? 1 : 2);
      if (!finalText) assert.equal(accepted.mock.calls[1].arguments[0].clientMessageId, clientMessageId);
      assert.equal(transcript.filter((message) => message.clientMessageId === clientMessageId).length, 1);
      assert.deepEqual(
        reopened
          .read()
          .messages.filter((message) => message.answers === clientMessageId)
          .map((message) => message.text),
        [finalText || "The agent finished without a reply."],
      );
      assert.equal(reopened.read().messages.find((message) => message.id === clientMessageId).pending, false);
    });
});

test("removing a queued scope lookup settles just its selection without another turn ending", async (t) => {
  const { ChatHost } = require("../agents/chat-host.cjs");
  const { ProjectStates } = require("../project-states.cjs");
  const { readAssistantReply } = require("../runtime/orchestrator-wiring.cjs");
  const { ASSISTANT_TASK_ID } = require("@milagre/shared/orchestrator");
  for (const phase of ["live", "after restart", "during Retry", "restart before notification", "save failure"]) {
    await t.test(phase, async (t) => {
      const home = "/home/chats";
      const key = home + "#7";
      const { store, ports, dir } = setup(t, { extraPorts: { chatsHome: async () => home, chatExists: async () => true } });
      let disk = {
        next_id: 8,
        worktrees: { 1: { path: home } },
        sessions: { 7: { id: 7, worktree_id: 1, orchestrator: { taskId: ASSISTANT_TASK_ID } } },
        messages: [],
      };
      const openStates = () =>
        new ProjectStates({
          read: async () => structuredClone(disk),
          save: async (_path, state) => {
            disk = structuredClone(state);
          },
        });
      let states = openStates();
      let current = store;
      let angelo;
      let notice;
      const host = () =>
        new ChatHost({
          states,
          broadcast() {},
          onQueuedRemoved: (id, entry, _hadWaiter, receipt) => {
            notice = [id, entry, receipt];
            if (phase !== "restart before notification") angelo.queueRemoved(...notice);
          },
        });
      let chats = host();
      chats.startingTurns.set(key, { provider: "kiro" });
      const accepted = Promise.withResolvers();
      ports.send = (request) => {
        const sending = chats.send(request);
        sending.then(accepted.resolve, accepted.reject);
        return sending;
      };
      const read = t.mock.fn((at, id, duplicate) => readAssistantReply(states, chats, at, id, duplicate));
      ports.replyAfter = read;
      angelo = createOrchestrator({ store, ports });
      const ask = store.addMessage({ role: "user", text: "Which PRs merged today?" });
      const scope = store.addMessage({ role: "bot", answers: ask.id, text: "Which scope?", choices: ["All PRs", "PRs from my tasks"] });
      const task = await angelo.send("All PRs", { replyTo: scope.id });
      assert.equal((await accepted.promise).queued, true);
      const [entry] = (await states.get(home)).sessions[7].queued;
      if (phase === "restart before notification") {
        assert.equal(await chats.removeQueued(key, entry.id), true);
        assert.ok(current.task(task.id));
        states = openStates();
      }
      if (phase === "save failure") {
        t.mock.method(
          states,
          "flush",
          async () => {
            throw new Error("disk full");
          },
          { times: 1 },
        );
        await assert.rejects(chats.removeQueued(key, entry.id), /disk full/);
        assert.ok(current.task(task.id));
        assert.equal(notice, undefined);
      }
      if (phase !== "live" && phase !== "save failure") {
        chats = host();
        chats.startingTurns.set(key, { provider: "kiro" });
        current = createOrchestratorStore({ file: path.join(dir, "orchestrator.json") });
        angelo = createOrchestrator({ store: current, ports });
        assert.equal(current.task(task.id).state, "failed");
        if (phase === "during Retry" || phase === "restart before notification") {
          await angelo.reroute(task.id);
          await until(() => read.mock.callCount() > 0);
        }
      }
      if (phase !== "restart before notification") {
        angelo.queueRemoved(key, entry, { clientMessageId: entry.clientMessageId, context: { kind: "lookup-cancelled", queueId: "another-queue-entry" } });
        assert.ok(current.task(task.id));
        assert.equal(await chats.removeQueued(key, entry.id), true);
      }
      await until(() => !current.task(task.id));
      assert.equal((await states.get(home)).sessions[7].queued, undefined);
      angelo.queueRemoved(...notice);
      assert.equal(await chats.removeQueued(key, entry.id), false);
      const messages = current.read().messages;
      assert.equal(messages.find((message) => message.id === entry.clientMessageId).pending, false);
      assert.deepEqual(
        messages.filter((message) => message.answers === entry.clientMessageId).map((message) => message.text),
        ["The queued request was cancelled."],
      );
    });
  }
});

test("retry reconciles a deduplicated lookup in its original Chat before releasing the recovery record", async (t) => {
  const { ChatHost } = require("../agents/chat-host.cjs");
  const { ProjectStates } = require("../project-states.cjs");
  const { readAssistantReply } = require("../runtime/orchestrator-wiring.cjs");
  const { chatKey } = require("@milagre/shared/agent-runs");
  const interrupted = /interrupted before Chat saved a result/;
  const expected = {
    completed: /^Two PRs merged\.$/,
    failed: /GitHub unavailable/,
    cancelled: /stopped/,
    queued: /^Two PRs merged\.$/,
    abandoned: interrupted,
    superseded: interrupted,
  };
  for (const [outcome, answer] of Object.entries(expected)) {
    const { store, ports } = setup(t, { extraPorts: { chatsHome: async () => "/home/chats", chatExists: async () => true } });
    const scopeQuestion = "Which PRs merged today?";
    store.update((current) => ({ ...current, tasks: [{ id: "lookup", prompt: scopeQuestion, scopeQuestion, state: "routing" }] }));
    const selection = store.addMessage({ role: "user", text: "All PRs", taskId: "lookup", pending: true });
    const user = { session_id: 42, role: "user", clientMessageId: selection.id };
    const reply = { session_id: 42, role: "assistant", outcome, body: outcome === "failed" ? "GitHub unavailable" : "Two PRs merged." };
    const next = { ...user, clientMessageId: "later" };
    const transcript = { queued: [], abandoned: [user], superseded: [user, next] }[outcome] ?? [user, reply, next, { ...reply, body: "Unrelated reply." }];
    const session = { id: 42, queued: outcome === "queued" ? [{ clientMessageId: selection.id }] : [] };
    const states = new ProjectStates({ read: async () => ({ sessions: { 42: session }, messages: transcript }) });
    const chats = new ChatHost({ states });
    const key = chatKey("/home/chats", 42);
    if (outcome === "superseded") chats.startingTurns.set(key, { provider: "claude" });
    const read = t.mock.fn((chat, id, duplicate) => readAssistantReply(states, chats, chat, id, duplicate));
    const send = t.mock.fn((request) => chats.send(request));
    const restarted = createOrchestrator({ store, ports: { ...ports, send, replyAfter: read } });
    await restarted.reroute("lookup");
    await until(() => read.mock.callCount() > 0);
    if (outcome === "queued") {
      assert.equal(store.task("lookup").state, "routing");
      assert.equal(store.read().messages.find((message) => message.id === selection.id).pending, true);
      session.queued = [];
      chats.startingTurns.set(key, { provider: "claude" });
      transcript.push(user, { ...reply, outcome: undefined, body: "Checking…" });
      restarted.observe("/home/chats#42", { type: "turn-completed" });
      await until(() => read.mock.callCount() === 2);
      assert.equal(store.task("lookup").state, "routing");
      chats.startingTurns.delete(key);
      transcript.push({ ...reply, outcome: "completed" });
      restarted.observe("/home/chats#42", { type: "turn-completed" });
    }
    await until(() => !store.task("lookup"));
    assert.equal(send.mock.callCount(), 1);
    assert.equal(send.mock.calls[0].arguments[0].clientMessageId, selection.id);
    const answers = store.read().messages.filter((message) => message.answers === selection.id);
    assert.equal(answers.length, 1);
    assert.match(answers[0].text, answer);
    assert.equal(store.read().messages.find((message) => message.id === selection.id).pending, false);
  }
});

test("a tapped command-shaped option is a reply to its question", async (t) => {
  const runDirect = t.mock.fn(async () => ({ provider: "claude", model: "selected" }));
  const { orchestrator, store } = setup(t, { reply: { intent: "chat", reply: "Thanks." }, extraPorts: { runDirect } });
  const original = store.addMessage({ role: "user", text: "What options do I have?", at: 1 });
  const label = "run on claude: inspect the build";
  const parent = store.addMessage({ role: "bot", answers: original.id, choices: [label, "Later"], text: "Choose one.", at: 2 });
  const task = await orchestrator.send(label, { replyTo: parent.id });
  await settled(orchestrator, task.id);
  assert.equal(runDirect.mock.callCount(), 0);
  assert.equal(store.read().messages.findLast((message) => message.role === "user").replyTo.id, parent.id);
  store.addMessage({ role: "bot", answers: original.id, choices: [label, "Later"], text: "Choose one.", at: 3 });
  await orchestrator.send(label);
  assert.equal(runDirect.mock.callCount(), 1);
  assert.equal(store.read().messages.findLast((message) => message.role === "user").replyTo, null);
});

test("a reply about several tasks keeps them, in its order, for the thread to list", async (t) => {
  const tasks = ["a", "b", "c"].map((id) => ({ id, prompt: `Task ${id}`, title: `Task ${id}`, state: "started", projectPath: "/p/milagre", sessionId: 1 }));
  const call = async () => JSON.stringify({ intent: "chat", reply: "Two PRs are ready to merge.", tasks: ["c", "a", "missing"] });
  const { orchestrator, store } = setup(t, { extraPorts: { routerCall: () => call } });
  store.update((current) => ({ ...current, tasks }));
  const sent = await orchestrator.send("which PRs can we merge?");
  await settled(orchestrator, sent.id);
  const reply = store.read().messages.find((message) => message.role === "bot");
  assert.equal(reply.text, "Two PRs are ready to merge.");
  assert.deepEqual(reply.taskIds, ["c", "a"]);
});

test("an explicit provider request bypasses routing, learning, roles and task creation even while the Orchestrator is off", async (t) => {
  const chat = { kind: "direct", projectPath: "/p/rdfood", sessionId: 9, provider: "codex", model: "chosen" };
  const requests = [];
  const { orchestrator, store } = setup(t, {
    enabled: false,
    extraPorts: {
      routerCall: () => assert.fail("router must not run"),
      learnCall: () => assert.fail("learning must not run"),
      runDirect: async (request) => {
        requests.push(request);
        return chat;
      },
    },
  });
  const result = await orchestrator.send("run on Codex model=chosen project=rdfood: Analyze the schema", { permissionMode: "ask" });
  assert.deepEqual(result, chat);
  assert.deepEqual(requests, [{ provider: "codex", model: "chosen", project: "rdfood", prompt: "Analyze the schema", permissionMode: "ask", images: [] }]);
  assert.equal(store.read().tasks.length, 0);
  assert.equal(store.read().messages.length, 2);
  assert.equal(
    store.read().messages.some((message) => message.pending),
    false,
  );
  await assert.rejects(orchestrator.send("run on Codex invalid=true: Analyze"), /Use model=/);
  await assert.rejects(orchestrator.send("run on Codex: Analyze", { analysis: { provider: "claude" } }), /not both/);
  assert.equal(store.read().tasks.length, 0);
});

test("changing a remote task's role leaves only one active agent", async (t) => {
  const remoteStarts = [];
  const remoteRunning = new Set();
  const studioPath = "/p/happiergym";
  const studio = setup(t, {
    extraPorts: {
      projects: async () => [{ path: studioPath, name: "happiergym" }],
      capacity: async () => ({ cpu: 0.1, memoryFree: 0.8, agents: 0 }),
      send: async (request) => {
        remoteStarts.push(request);
        remoteRunning.add(`${request.projectPath}#${request.sessionId}`);
      },
      stop: async (key) => {
        remoteRunning.delete(key);
      },
    },
  });
  const invoked = [];
  const remote = {
    enabled: () => true,
    list: () => [{ id: "studio-id", name: "Studio" }],
    invoke: async (_id, method, args) => {
      invoked.push(method);
      if (method === "orchestrator:capacity") return studio.orchestrator.capacity();
      if (method === "orchestrator:read") return studio.orchestrator.snapshot();
      if (method === "orchestrator:start-here") return studio.orchestrator.startHere(args[0]);
      if (method === "orchestrator:task:reroute") return studio.orchestrator.reroute(args[0], args[1]);
      if (method === "orchestrator:task:undo") return studio.orchestrator.undo(args[0]);
      throw new Error(`Unexpected method ${method}`);
    },
  };
  const mac = setup(t, {
    remote,
    reply: { project: "/p/happiergym", role: "build", title: "Fix timer", confidence: 0.9 },
  });
  const task = await mac.orchestrator.send("fix the timer");
  await until(() => Boolean(mac.store.task(task.id)?.remoteTaskId && mac.store.task(task.id)?.state === "started"));
  await until(() => remoteStarts.length === 1);
  const original = mac.store.task(task.id);
  assert.equal(remoteRunning.size, 1, "exactly one remote agent is active before the role change");
  assert.equal(mac.calls.sent.length, 0, "the sender has not started a local copy");
  assert.equal(studio.store.task(original.remoteTaskId).role, "build");
  await mac.orchestrator.reroute(task.id, { role: "security" });
  await until(() => mac.calls.sent.length > 0 || remoteStarts.length > 1);
  assert.equal(remoteRunning.size + mac.calls.sent.length, 1, "changing a task's role must leave only one agent working on it");
  assert.equal(mac.store.task(task.id).remoteTaskId, original.remoteTaskId, "the task stays with its owning computer");
});

test("a remote task that can't be re-routed keeps its owner and starts no copy", async (t) => {
  const remote = {
    enabled: () => true,
    list: () => [{ id: "studio-id", name: "Studio" }],
    invoke: async (_id, method) => {
      if (method === "orchestrator:task:reroute") throw new Error("offline");
      throw new Error(`Unexpected method ${method}`);
    },
  };
  const mac = setup(t, { remote });
  mac.store.update((current) => ({
    ...current,
    tasks: [
      {
        id: "t1",
        prompt: "x",
        title: "x",
        state: "started",
        role: "build",
        projectPath: "/p/happiergym",
        sessionId: 3,
        remoteComputerId: "studio-id",
        remoteTaskId: "r1",
        reason: {},
        answered: [],
        images: 0,
      },
    ],
  }));
  await assert.rejects(() => mac.orchestrator.reroute("t1", { role: "security" }), /offline/);
  assert.equal(mac.store.task("t1").remoteTaskId, "r1");
  assert.equal(mac.calls.sent.length, 0);
  assert.deepEqual(mac.calls.stopped, []);
});

const RUN = { routineId: "r1", runId: "run1", name: "Morning triage" };

test("an Angelo Routine's Run always starts a task, even when the router would only have replied", async (t) => {
  const { orchestrator, store, calls } = setup(t, {
    reply: { ...BRIEFED, intent: "chat", reply: "Two tasks are running.", project: "/p/rdfood", prompt: null, summary: null, title: "Triage the inbox" },
  });
  const task = await orchestrator.sendFromRoutine("triage the rdfood inbox", { ...RUN, permissionMode: "full" });
  await until(() => store.task(task.id)?.state === "started");
  const saved = store.task(task.id);
  assert.deepEqual(saved.routine, RUN);
  assert.equal(saved.projectPath, "/p/rdfood");
  assert.equal(saved.permissionMode, "full");
  assert.equal(calls.sent.length, 1);
  const sent = store.read().messages[0];
  assert.deepEqual(sent.routine, { routineId: "r1", name: "Morning triage" });
  assert.equal(sent.taskId, task.id);
  assert.ok(!store.read().messages.some((message) => message.text === "Two tasks are running."), "a Routine's Run gets no chat reply");
});

test("a Routine Run right after a restart loads its creator Chat first, so it keeps that Chat's mode and Projects", async () => {
  const { routineRuns } = require("./execution-grant.cjs");
  const loaded = new Map();
  const scopeForChat = (chatId, savedMode) => {
    if (!loaded.has(chatId)) throw new Error("Chat is unavailable or archived");
    return { projectPaths: ["/p/gym", "/p/rdfood"], permissionMode: savedMode };
  };
  const loadChat = async (chatId) => {
    await new Promise((resolve) => setImmediate(resolve));
    loaded.set(chatId, { permissionMode: "full" });
    return loaded.get(chatId);
  };
  const sent = [];
  const runs = routineRuns(async (prompt, run) => (sent.push(run.executionGrant), prompt), scopeForChat, loadChat);
  await runs("triage", { createdBy: { kind: "agent", chatId: "/p/gym#4" }, permissionMode: "full" });
  assert.deepEqual(sent, [{ projectPaths: ["/p/gym", "/p/rdfood"], permissionMode: "full" }]);
  await runs("triage", { createdBy: { kind: "user" }, permissionMode: "full" });
  assert.equal(sent[1], null);
  const failing = routineRuns(
    async (prompt, run) => (sent.push(run.executionGrant), prompt),
    scopeForChat,
    async () => {
      throw new Error("gone");
    },
  );
  await failing("triage", { createdBy: { kind: "agent", chatId: "/p/other#1" }, permissionMode: "full" });
  assert.deepEqual(sent[2], { projectPaths: ["/p/other"], permissionMode: "ask" }, "a creator that can't load falls back to Ask in its own Project");
});

test("an Angelo Routine an agent set up runs within that Chat's Projects and mode, not Angelo's", async (t) => {
  const { routineGrant } = require("./execution-grant.cjs");
  const { orchestrator, store, calls } = setup(t, { reply: { ...BRIEFED, project: "/p/rdfood" } });
  orchestrator.saveSettings({ permissionMode: "full" });
  const createdBy = { kind: "agent", chatId: "/p/gym#4" };
  const scopes = { "/p/gym#4": { projectPaths: ["/p/gym"], permissionMode: "full" } };
  const grant = routineGrant({ createdBy, permissionMode: "auto" }, (chatId) => scopes[chatId] ?? null);
  assert.deepEqual(grant, { projectPaths: ["/p/gym"], permissionMode: "auto" }, "never more than the mode it was set up with");
  assert.equal(
    routineGrant({ createdBy: { kind: "user" }, permissionMode: "full" }, () => scopes["/p/gym#4"]),
    null,
  );
  assert.deepEqual(
    routineGrant({ createdBy, permissionMode: "full" }, () => {
      throw new Error("Chat is unavailable or archived");
    }),
    { projectPaths: ["/p/gym"], permissionMode: "ask" },
  );
  const liveless = (_chatId, savedMode) => ({ projectPaths: ["/p/gym"], permissionMode: savedMode });
  assert.equal(
    routineGrant({ createdBy, permissionMode: "full" }, liveless, () => "ask").permissionMode,
    "ask",
    "with no live mode the Chat's saved mode counts, not the Routine's",
  );
  assert.equal(routineGrant({ createdBy, permissionMode: "full" }, liveless, () => undefined).permissionMode, "ask");
  const task = await orchestrator.sendFromRoutine("triage the rdfood inbox", { ...RUN, permissionMode: "auto", executionGrant: grant });
  assert.equal(store.task(task.id).permissionMode, "auto");
  assert.deepEqual(store.task(task.id).executionGrant, grant);
  await until(() => store.task(task.id)?.state === "waiting");
  await orchestrator.startNow(task.id).catch(() => {});
  await until(() => store.task(task.id)?.state === "failed");
  assert.match(store.task(task.id).error, /outside the originating MCP grant/);
  assert.equal(calls.sent.length, 0);
});

test("an Angelo Routine's Run fails while the Orchestrator is off", async (t) => {
  const { orchestrator, store } = setup(t, { enabled: false });
  await assert.rejects(orchestrator.sendFromRoutine("triage", RUN), /Turn Angelo on/);
  assert.equal(store.read().tasks.length, 0);
});

test("a typed reply to a started task stays in the conversation and reaches its Chat", async (t) => {
  const { orchestrator, store, calls } = setup(t);
  const task = await orchestrator.send("fix happiergym timer");
  await settled(orchestrator, task.id);
  await orchestrator.replyToTask(store.task(task.id), "also the pause button", null);
  assert.ok(store.read().messages.some((message) => message.role === "user" && message.text === "also the pause button"));
  assert.ok(calls.sent.some((request) => request.body?.includes?.("also the pause button") || request.prompt?.includes?.("also the pause button")));
});
