const assert = require("node:assert/strict");
const test = require("node:test");
const { normalizeOrchestratorSettings } = require("@milagre/shared/orchestrator");
const { setup, until } = require("./service-test-helpers.cjs");
const { createIdeaFollowUps, FOLLOW_UP_PROMPT } = require("./idea-follow-ups.cjs");

const at = (day, hour) => new Date(2026, 11, day, hour).getTime();

const BRIEFED = {
  intent: "task",
  project: "/p/rdfood",
  role: "build",
  title: "Fix the sign-in race on desktop",
  reason: "The idea names rdfood",
  confidence: 0.9,
  reply: "On it.",
  summary: "Guard the sign-in sheet against the double submit.",
  assumptions: [],
  prompt: "In rdfood, guard SignInSheet.tsx against the double submit.",
  question: null,
};

const IDEA = {
  text: "Desktop sign-in shows the passkey prompt twice too.",
  title: "Fix the sign-in race on desktop",
  detail: "SignInSheet.tsx:88",
  brief: "SignInSheet.tsx:88 submits twice when Enter and the button fire together, like #1702 on the phone.",
};

function ideasSetup(t, { clock = { now: at(14, 12) }, settings = {}, reply = BRIEFED } = {}) {
  const notices = [];
  const context = setup(t, { reply, now: () => clock.now, extraPorts: { notify: (notice) => notices.push(notice) } });
  context.store.update((current) => ({ ...current, settings: normalizeOrchestratorSettings({ ...current.settings, ...settings }) }));
  const ideaMessages = () => context.store.read().messages.filter((message) => message.kind === "idea");
  const propose = (idea = IDEA) => context.orchestrator.proposeIdea(idea, { source: "follow-up", projectPath: "/p/rdfood", fromTaskId: null });
  return { ...context, clock, notices, ideaMessages, propose };
}

test("an idea is Angelo's own message with a notification, and Do it starts a task in the idea's Project", async (t) => {
  const { orchestrator, store, notices, ideaMessages, propose } = ideasSetup(t);
  assert.equal(propose().status, "posted");
  const [message] = ideaMessages();
  assert.equal(message.role, "bot");
  assert.equal(message.text, IDEA.text);
  assert.equal(message.idea.status, "open");
  assert.deepEqual(notices, [{ requestId: `angelo-idea:${message.idea.id}`, title: "Angelo has an idea", body: IDEA.text }]);

  const idea = orchestrator.resolveIdea(message.id, "accept");
  assert.equal(idea.status, "accepted");
  await until(() => store.task(idea.taskId)?.state === "waiting");
  const task = store.task(idea.taskId);
  assert.deepEqual(task.executionGrant.projectPaths, ["/p/rdfood"]);
  assert.match(task.request, /^Fix the sign-in race on desktop\n\nSignInSheet\.tsx:88/);
  const doIt = store.read().messages.find((entry) => entry.role === "user" && entry.taskId === idea.taskId);
  assert.equal(doIt.text, "Do it");
  assert.equal(doIt.replyTo.id, message.id);

  assert.equal(orchestrator.resolveIdea(message.id, "undo").status, "open");
  assert.equal(store.task(idea.taskId), null, "Undo takes the task back before it starts");
});

test("Do it runs in the idea's Project even when routing would pick another", async (t) => {
  const { orchestrator, store, ideaMessages, propose } = ideasSetup(t, { reply: { ...BRIEFED, project: "/p/happiergym" } });
  propose();
  const idea = orchestrator.resolveIdea(ideaMessages()[0].id, "accept");
  await until(() => store.task(idea.taskId)?.state === "waiting");
  assert.equal(store.task(idea.taskId).projectPath, "/p/rdfood");
});

test("the day's count, dropped ideas and Ask me tomorrow outlast the conversation's history", (t) => {
  const { orchestrator, store, clock, ideaMessages, propose } = ideasSetup(t, { settings: { ideasPerDay: 3 } });
  for (const n of [1, 2]) propose({ ...IDEA, title: `Idea ${n}` });
  const [first, second] = ideaMessages();
  orchestrator.resolveIdea(first.id, "dismiss");
  orchestrator.resolveIdea(second.id, "later");
  for (let n = 0; n < 160; n += 1) store.addMessage({ role: "bot", text: `Reply ${n}` });
  assert.deepEqual(ideaMessages(), []);

  assert.equal(propose({ ...IDEA, title: "Idea 1" }).status, "duplicate");
  assert.equal(propose({ ...IDEA, title: "Idea 3" }).status, "posted");
  assert.equal(propose({ ...IDEA, title: "Idea 4" }).status, "held");

  clock.now = at(14, 13);
  orchestrator.ideasTick();
  assert.deepEqual(
    ideaMessages().map((message) => message.idea.title),
    ["Idea 3"],
    "a put-off idea waits for tomorrow even when there is room",
  );
  clock.now = at(15, 8);
  orchestrator.ideasTick();
  assert.deepEqual(
    ideaMessages().map((message) => message.idea.title),
    ["Idea 3", "Idea 2", "Idea 4"],
  );
});

test("ideas wait in line up to a limit, and nothing posts while Angelo is off", (t) => {
  const { orchestrator, store, clock, ideaMessages, propose } = ideasSetup(t, { clock: { now: at(14, 23) } });
  for (let n = 0; n < 30; n += 1) assert.equal(propose({ ...IDEA, title: `Idea ${n}` }).status, "held");
  assert.deepEqual(propose({ ...IDEA, title: "One more" }), { status: "full" });
  store.update((current) => ({ ...current, settings: normalizeOrchestratorSettings({ ...current.settings, enabled: false }) }));
  clock.now = at(15, 8);
  orchestrator.ideasTick();
  assert.equal(ideaMessages().length, 0);
});

test("past the day's cap and in quiet hours an idea waits, then posts when its time comes", (t) => {
  const { orchestrator, clock, ideaMessages, propose } = ideasSetup(t, { settings: { ideasPerDay: 3 } });
  for (const n of [1, 2, 3]) assert.equal(propose({ ...IDEA, title: `Idea ${n}` }).status, "posted");
  assert.deepEqual(propose({ ...IDEA, title: "Idea 4" }), { status: "held", showAt: at(15, 8) });
  clock.now = at(14, 23);
  orchestrator.ideasTick();
  assert.equal(ideaMessages().length, 3);
  clock.now = at(15, 8);
  orchestrator.ideasTick();
  assert.deepEqual(
    ideaMessages().map((message) => message.idea.title),
    ["Idea 1", "Idea 2", "Idea 3", "Idea 4"],
  );
});

test("an idea proposed in quiet hours waits for them to end, and nothing notifies before", (t) => {
  const { orchestrator, notices, ideaMessages, propose, clock } = ideasSetup(t, { clock: { now: at(14, 23) } });
  assert.deepEqual(propose(), { status: "held", showAt: at(15, 8) });
  assert.equal(propose().status, "duplicate", "a held idea isn't proposed twice");
  assert.deepEqual(notices, []);
  clock.now = at(15, 8);
  orchestrator.ideasTick();
  assert.equal(ideaMessages().length, 1);
  assert.equal(notices.length, 1);
});

test("turning quiet hours off posts the ideas they held at the next tick", (t) => {
  const { orchestrator, store, ideaMessages, propose } = ideasSetup(t, { clock: { now: at(14, 23) } });
  assert.equal(propose().status, "held");
  orchestrator.ideasTick();
  assert.equal(ideaMessages().length, 0);
  store.update((current) => ({ ...current, settings: normalizeOrchestratorSettings({ ...current.settings, ideasQuiet: null }) }));
  orchestrator.ideasTick();
  assert.equal(ideaMessages().length, 1);
  assert.deepEqual(store.read().ideas.held, []);
});

test("Not now, Ask me tomorrow and Don't suggest like this each undo, and the last one teaches memory", (t) => {
  const { orchestrator, store, clock, ideaMessages, propose } = ideasSetup(t);
  propose();
  const [message] = ideaMessages();
  assert.equal(propose().status, "duplicate");
  assert.equal(orchestrator.resolveIdea(message.id, "dismiss").status, "dismissed");
  assert.equal(propose().status, "duplicate", "Not now drops it for good");
  assert.equal(orchestrator.resolveIdea(message.id, "undo").status, "open");

  const never = orchestrator.resolveIdea(message.id, "never");
  assert.equal(never.status, "never");
  const note = store.read().memory.notes.find((entry) => entry.text.includes(IDEA.title));
  assert.equal(note.project, "/p/rdfood");
  orchestrator.resolveIdea(message.id, "undo");
  assert.equal(
    store.read().memory.notes.some((entry) => entry.text.includes(IDEA.title)),
    false,
  );

  assert.equal(orchestrator.resolveIdea(message.id, "later").askAt, at(15, 8));
  store.addMessage({ role: "bot", text: "Something else" });
  clock.now = at(15, 8);
  orchestrator.ideasTick();
  const asked = store.read().messages.at(-1);
  assert.equal(asked.kind, "idea");
  assert.equal(asked.idea.status, "open");
  assert.equal(asked.idea.id, message.idea.id);
  assert.equal(ideaMessages().length, 1, "it moves to the end of the conversation");
});

test("a typed yes starts the newest idea with what else was said, and a quoted no drops it", async (t) => {
  const { orchestrator, store, ideaMessages, propose } = ideasSetup(t);
  propose();
  const task = await orchestrator.send("yes, only on desktop", { sentAs: "shown-1" });
  const [message] = ideaMessages();
  assert.equal(message.idea.status, "accepted");
  assert.equal(task.id, message.idea.taskId);
  assert.match(task.request, /The owner added: only on desktop$/);
  assert.equal(store.read().messages.find((entry) => entry.taskId === task.id && entry.role === "user").sentAs, "shown-1");

  propose({ ...IDEA, title: "Add a smoke test for sign-in" });
  const second = ideaMessages().at(-1);
  assert.equal(await orchestrator.send("not now", { replyTo: second.id }), null);
  assert.equal(ideaMessages().at(-1).idea.status, "dismissed");
  assert.equal(store.read().messages.at(-1).text, "not now");
});

test("an agent's yes through Angelo never answers the owner's idea", async (t) => {
  const { orchestrator, ideaMessages, propose } = ideasSetup(t);
  propose();
  await orchestrator.send("yes", {}, { projectPaths: ["/p/rdfood"], permissionMode: "ask" });
  assert.equal(ideaMessages()[0].idea.status, "open");
});

test("a finished task looks once for follow-ups, and only while they're on", async (t) => {
  const { store, orchestrator, ideaMessages } = ideasSetup(t, { settings: { ideasFollowUps: true } });
  store.update((current) => ({
    ...current,
    tasks: [
      ...current.tasks,
      { id: "t1", prompt: "Fix #1702", title: "Fix #1702", state: "started", projectPath: "/p/rdfood", sessionId: 3, provider: "claude" },
    ],
  }));
  const asked = [];
  let session = { id: 3 };
  const followUps = createIdeaFollowUps({
    store,
    settings: () => store.read().settings,
    now: () => 5,
    taskOfChat: (chatId) => (chatId === "/p/rdfood#3" ? store.task("t1") : null),
    sessionOf: () => session,
    messageTask: async (taskId, text) => asked.push([taskId, text]),
    ideas: { propose: (input, origin) => orchestrator.proposeIdea(input, origin) },
  });
  assert.deepEqual(followUps.tools("/p/rdfood#9"), []);
  session = { id: 3, orchestrator: { blocked: { reason: "Sign in" } } };
  followUps.observe("/p/rdfood#3", { type: "turn-completed" });
  session = { id: 3 };
  followUps.observe("/p/rdfood#3", { type: "turn-failed" });
  assert.equal(store.task("t1").followUpAt, undefined);

  followUps.observe("/p/rdfood#3", { type: "turn-completed" });
  followUps.observe("/p/rdfood#3", { type: "turn-completed" });
  await until(() => asked.length === 1);
  assert.deepEqual(asked, [["t1", FOLLOW_UP_PROMPT]]);
  assert.equal(store.task("t1").followUpAt, 5);

  const [tool] = followUps.tools("/p/rdfood#3");
  assert.equal(tool.name, "orchestrator_propose_idea");
  session = { id: 3, summary: { pullRequests: ["https://github.com/the-ptf/milagre/pull/1702", "push:the-ptf/milagre:fix/sign-in"] } };
  await tool.run(IDEA);
  const [{ text, idea }] = ideaMessages();
  assert.equal(text, IDEA.text);
  assert.deepEqual([idea.fromTaskId, idea.projectPath, idea.detail, idea.after], ["t1", "/p/rdfood", "SignInSheet.tsx:88", "#1702"]);

  store.update((current) => ({ ...current, settings: normalizeOrchestratorSettings({ ...current.settings, ideasFollowUps: false }) }));
  assert.deepEqual(followUps.tools("/p/rdfood#3"), []);
});
