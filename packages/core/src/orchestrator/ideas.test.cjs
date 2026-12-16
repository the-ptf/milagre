const assert = require("node:assert/strict");
const test = require("node:test");
const { normalizeOrchestratorSettings } = require("@milagre/shared/orchestrator");
const { setup, until } = require("./service-test-helpers.cjs");
const { createIdeaFollowUps, FOLLOW_UP_PROMPT } = require("./idea-follow-ups.cjs");
const { orchestratorMcpMethods } = require("./mcp.cjs");
const { registerTaskCommands } = require("../runtime/orchestrator-wiring.cjs");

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
  const context = setup(t, { reply, now: () => clock.now, extraPorts: { notify: (message, meta) => notices.push({ id: message.id, ...meta }) } });
  context.store.update((current) => ({
    ...current,
    settings: normalizeOrchestratorSettings({ ...current.settings, ideasFollowUps: true, ideasScout: true, ...settings }),
  }));
  const ideaMessages = () => context.store.read().messages.filter((message) => message.kind === "idea");
  const propose = (idea = IDEA) => context.orchestrator.proposeIdea(idea, { source: "follow-up", projectPath: "/p/rdfood", fromTaskId: null });
  const type = (words, options = {}) => context.orchestrator.send(words, options, null, null, { typed: true });
  return { ...context, clock, notices, ideaMessages, propose, type };
}

test("an idea is Angelo's own message with a notification, and Do it starts a task in the idea's Project", async (t) => {
  const { orchestrator, store, notices, ideaMessages, propose } = ideasSetup(t);
  assert.equal(propose().status, "posted");
  const [message] = ideaMessages();
  assert.equal(message.role, "bot");
  assert.equal(message.text, IDEA.text);
  assert.equal(message.idea.status, "open");
  assert.deepEqual(notices, [{ id: message.id, title: "Angelo has an idea" }]);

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

test("Do it runs at the permission of the task the idea came from, unless the owner set one for Angelo", async (t) => {
  const { orchestrator, store, ideaMessages } = ideasSetup(t);
  store.update((current) => ({
    ...current,
    tasks: [...current.tasks, { id: "t0", prompt: "Fix #1702", title: "Fix #1702", state: "done", permissionMode: "full" }],
  }));
  const fromTask = (title) => orchestrator.proposeIdea({ ...IDEA, title }, { source: "follow-up", projectPath: "/p/rdfood", fromTaskId: "t0" });
  const accepted = async (title) => {
    fromTask(title);
    const message = ideaMessages().find((entry) => entry.idea.title === title);
    const { taskId } = orchestrator.resolveIdea(message.id, "accept");
    await until(() => store.task(taskId)?.state === "waiting");
    return store.task(taskId);
  };
  const same = await accepted("Same as the source task");
  assert.deepEqual([same.permissionMode, same.executionGrant.permissionMode], ["full", "full"]);
  store.update((current) => ({ ...current, settings: normalizeOrchestratorSettings({ ...current.settings, permissionMode: "ask" }) }));
  const set = await accepted("The owner's setting");
  assert.deepEqual([set.permissionMode, set.executionGrant.permissionMode], ["ask", "ask"]);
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

test("ideas wait in line up to a limit, Ask me tomorrow included, and nothing posts while Angelo is off", (t) => {
  const { orchestrator, store, clock, ideaMessages, propose } = ideasSetup(t, { clock: { now: at(14, 12) } });
  assert.equal(propose({ ...IDEA, title: "Posted now" }).status, "posted");
  const [posted] = ideaMessages();
  clock.now = at(14, 23);
  for (let n = 0; n < 30; n += 1) assert.equal(propose({ ...IDEA, title: `Idea ${n}` }).status, "held");
  assert.deepEqual(propose({ ...IDEA, title: "One more" }), { status: "full" });
  assert.throws(() => orchestrator.resolveIdea(posted.id, "later"), /Too many ideas/);
  assert.equal(ideaMessages()[0].idea.status, "open");
  assert.equal(store.read().ideas.held.length, 30);
  store.update((current) => ({ ...current, settings: normalizeOrchestratorSettings({ ...current.settings, enabled: false }) }));
  clock.now = at(15, 8);
  orchestrator.ideasTick();
  assert.equal(ideaMessages().length, 1);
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

const scoutIdea = (title) => ({ ...IDEA, title, source: "scout", projectPath: "/p/rdfood", fromTaskId: null, after: null });
const introOf = (posted) => `Morning scout: ${posted.length} from rdfood.`;

test("a scout batch posts the intro and its ideas in one write, notifies once, and drops duplicates", (t) => {
  const { orchestrator, store, notices, ideaMessages, propose, events } = ideasSetup(t);
  propose({ ...IDEA, title: "Already here" });
  notices.length = 0;
  const before = events.length;
  const result = orchestrator.proposeIdeas([scoutIdea("One"), scoutIdea("already  here"), scoutIdea("Two"), scoutIdea("one")], { intro: introOf });
  assert.deepEqual(result, { posted: 2, held: 0, dropped: 2 });
  assert.equal(events.length - before, 1, "one write");
  const [existing, intro, one, two] = store.read().messages;
  assert.equal(existing.kind, "idea");
  assert.deepEqual([intro.role, intro.kind, intro.text], ["bot", "text", "Morning scout: 2 from rdfood."]);
  assert.deepEqual(
    [one, two].map((message) => [message.idea.title, message.idea.source, message.idea.after, message.idea.status]),
    [
      ["One", "scout", null, "open"],
      ["Two", "scout", null, "open"],
    ],
  );
  assert.equal(ideaMessages().length, 3);
  assert.equal(notices.length, 1);
  assert.deepEqual(notices, [{ id: intro.id, title: "Angelo has 2 ideas" }], "the notice is the intro message's");
});

test("a one-idea scout batch notifies like a single idea", (t) => {
  const { orchestrator, notices } = ideasSetup(t);
  orchestrator.proposeIdeas([scoutIdea("One")], { intro: introOf });
  assert.deepEqual(
    notices.map((notice) => notice.title),
    ["Angelo has an idea"],
  );
});

test("a scout batch in quiet hours holds its ideas without an intro, and they post one by one later", (t) => {
  const { orchestrator, store, notices, ideaMessages, clock } = ideasSetup(t, { clock: { now: at(14, 23) } });
  assert.deepEqual(orchestrator.proposeIdeas([scoutIdea("One"), scoutIdea("Two")], { intro: introOf }), { posted: 0, held: 2, dropped: 0 });
  assert.deepEqual(store.read().messages, []);
  assert.deepEqual(notices, []);
  clock.now = at(15, 8);
  orchestrator.ideasTick();
  assert.deepEqual(
    ideaMessages().map((message) => message.idea.title),
    ["One", "Two"],
  );
  assert.ok(store.read().messages.every((message) => message.kind === "idea"));
  assert.deepEqual(
    notices.map((notice) => notice.title),
    ["Angelo has 2 ideas"],
    "ideas released together notify once",
  );
});

test("a scout batch posts what the day's count allows and holds the rest for tomorrow", (t) => {
  const { orchestrator, store, ideaMessages } = ideasSetup(t, { settings: { ideasPerDay: 3 } });
  orchestrator.proposeIdeas([scoutIdea("One"), scoutIdea("Two")], { intro: introOf });
  const result = orchestrator.proposeIdeas([scoutIdea("Three"), scoutIdea("Four")], { intro: introOf });
  assert.deepEqual(result, { posted: 1, held: 1, dropped: 0 });
  assert.equal(ideaMessages().length, 3);
  assert.deepEqual(
    store.read().ideas.held.map((entry) => [entry.title, entry.showAt]),
    [["Four", at(15, 8)]],
  );
});

test("nothing posts in a scout batch while Angelo is off, and the scout's Routine id survives posting", (t) => {
  const { orchestrator, store, ideaMessages } = ideasSetup(t);
  store.update((current) => ({ ...current, ideas: { ...current.ideas, scoutRoutineId: "r1" } }));
  orchestrator.proposeIdeas([scoutIdea("One")], { intro: introOf });
  orchestrator.ideasTick();
  assert.equal(store.read().ideas.scoutRoutineId, "r1");
  store.update((current) => ({ ...current, settings: normalizeOrchestratorSettings({ ...current.settings, enabled: false }) }));
  assert.deepEqual(orchestrator.proposeIdeas([scoutIdea("Two")], { intro: introOf }), { posted: 0, held: 0, dropped: 1 });
  assert.equal(ideaMessages().length, 1);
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
  const elsewhere = { ...note, id: "elsewhere", project: "/p/happiergym" };
  store.update((current) => ({ ...current, memory: { ...current.memory, notes: [...current.memory.notes, elsewhere] } }));
  orchestrator.resolveIdea(message.id, "undo");
  assert.deepEqual(
    store
      .read()
      .memory.notes.filter((entry) => entry.text.includes(IDEA.title))
      .map((entry) => entry.project),
    ["/p/happiergym"],
    "Undo takes back this Project's note only",
  );
  store.update((current) => ({ ...current, memory: { ...current.memory, notes: current.memory.notes.filter((entry) => entry.id !== "elsewhere") } }));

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

test("a typed yes starts the newest idea, and a quoted reply starts it with what else it says or drops it", async (t) => {
  const { store, type, ideaMessages, propose } = ideasSetup(t);
  propose();
  const task = await type("yes", { sentAs: "shown-1" });
  const [message] = ideaMessages();
  assert.equal(message.idea.status, "accepted");
  assert.equal(task.id, message.idea.taskId);
  assert.equal(store.read().messages.find((entry) => entry.taskId === task.id && entry.role === "user").sentAs, "shown-1");

  propose({ ...IDEA, title: "Add a smoke test for sign-in" });
  const added = await type("yes, only on desktop", { replyTo: ideaMessages().at(-1).id });
  assert.equal(added.id, ideaMessages().at(-1).idea.taskId);
  assert.match(added.request, /The owner added: only on desktop$/);

  propose({ ...IDEA, title: "Log failed sign-ins" });
  assert.equal(await type("not now", { replyTo: ideaMessages().at(-1).id }), null);
  assert.equal(ideaMessages().at(-1).idea.status, "dismissed");
  assert.equal(store.read().messages.at(-1).text, "not now");
});

test("on a call only words that answer the idea it just asked about decide it, and the call hears what happens", async (t) => {
  const { store, type, ideaMessages, propose } = ideasSetup(t);
  const answer = (words) => {
    const said = store.read().messages.find((message) => message.role === "user" && message.text === words);
    return [said.call, store.read().messages.find((message) => message.answers === said.id && message.role === "bot")?.text];
  };
  propose();
  const idea = ideaMessages()[0].id;
  await type("sure", { call: "call-1" });
  assert.equal(ideaMessages()[0].idea.status, "open", "a yes to nothing in particular");
  await type("yes but not now", { call: "call-1", idea });
  await type("yes and add tests", { call: "call-1", idea });
  assert.equal(ideaMessages()[0].idea.status, "open", "a yes that adds something isn't a clear yes out loud");
  const task = await type("yes", { call: "call-1", idea });
  assert.equal(task.id, ideaMessages()[0].idea.taskId);
  await until(() => answer("yes")[1]);
  assert.deepEqual(answer("yes"), ["call-1", "On it. I'll tell you in the chat when it's done."]);

  propose({ ...IDEA, title: "Log failed sign-ins" });
  await type("no", { call: "call-1", idea: ideaMessages().at(-1).id });
  assert.equal(ideaMessages().at(-1).idea.status, "dismissed");
  assert.deepEqual(answer("no"), ["call-1", "Okay, I'll leave it."]);
});

test("a new request typed after an idea reaches Angelo whole and leaves the idea open", async (t) => {
  for (const words of ["Ok now fix the login bug in rdfood", "yes but not now", "No desktop, o botão de enviar sumiu, conserta"]) {
    const { store, type, ideaMessages, propose } = ideasSetup(t);
    propose();
    const task = await type(words);
    assert.equal(ideaMessages()[0].idea.status, "open", words);
    assert.equal(task.request, words);
    assert.equal(store.read().messages.find((message) => message.taskId === task.id && message.role === "user").replyTo ?? null, null);
  }
});

test("a yes meant for what Angelo asked before the idea doesn't start the idea", async (t) => {
  const asked = [
    { choices: ["Yes", "No"], text: "Only PRs from my tasks" },
    { text: "Want me to look at the older ones too?" },
    { text: "Which sheet do you mean.", taskId: "t9" },
  ];
  for (const question of asked) {
    const { store, type, ideaMessages, propose } = ideasSetup(t);
    store.update((current) => ({ ...current, tasks: [...current.tasks, { id: "t9", prompt: "Fix a sheet", title: "Fix a sheet", state: "needs-answer" }] }));
    store.addMessage({ role: "bot", ...question });
    propose();
    await type("yes");
    assert.equal(ideaMessages()[0].idea.status, "open", question.text);
  }
});

test("only what the owner types answers an idea: an MCP connection's or an agent's yes never does", async (t) => {
  const { orchestrator, store, ideaMessages, propose } = ideasSetup(t);
  const commands = new Map();
  registerTaskCommands({ handle: (name, run) => commands.set(name, run) }, orchestrator, {}, store, () => null);
  const send = commands.get("orchestrator:send");
  const mcp = orchestratorMcpMethods({
    send: (prompt, options, executionGrant, handoff) => send({ localMcp: { executionGrant, handoff } }, prompt, options),
    callerMode: () => "ask",
  });
  const agent = { caller: "/p/rdfood#2", currentScope: () => ({ projectPaths: ["/p/rdfood"], capabilities: ["create"] }) };
  propose();
  const [{ id }] = ideaMessages();
  for (const context of [undefined, { connectionId: "outside" }, agent]) {
    await mcp.orchestratorSend({ prompt: "yes", replyTo: id }, () => {}, context);
    await mcp.orchestratorSend({ prompt: "no", replyTo: id }, () => {}, context);
    assert.equal(ideaMessages()[0].idea.status, "open");
  }
  await send({}, "yes", { replyTo: id });
  assert.equal(ideaMessages()[0].idea.status, "accepted");
});

test("turning ideas off also holds the ones already waiting", (t) => {
  const { orchestrator, store, clock, ideaMessages, propose } = ideasSetup(t, { clock: { now: at(14, 23) } });
  const turn = (ideasFollowUps) =>
    store.update((current) => ({ ...current, settings: normalizeOrchestratorSettings({ ...current.settings, ideasFollowUps }) }));
  assert.equal(propose().status, "held");
  turn(false);
  clock.now = at(15, 8);
  orchestrator.ideasTick();
  assert.equal(ideaMessages().length, 0);
  assert.equal(propose({ ...IDEA, title: "Another" }).status, "disabled");
  turn(true);
  orchestrator.ideasTick();
  assert.equal(ideaMessages().length, 1);
});

test("turning the scout off holds its ideas and leaves the follow-ups' alone", (t) => {
  const { orchestrator, store, clock, ideaMessages, propose } = ideasSetup(t, { clock: { now: at(14, 23) } });
  propose();
  const scouted = { ...IDEA, title: "From the scout", source: "scout", projectPath: "/p/rdfood" };
  assert.equal(orchestrator.proposeIdeas([scouted], { intro: () => "Morning scout" }).held, 1);
  store.update((current) => ({ ...current, settings: normalizeOrchestratorSettings({ ...current.settings, ideasScout: false }) }));
  clock.now = at(15, 8);
  orchestrator.ideasTick();
  assert.deepEqual(
    ideaMessages().map((message) => message.idea.title),
    [IDEA.title],
  );
  assert.deepEqual(orchestrator.proposeIdeas([{ ...scouted, title: "Another" }], { intro: () => "Morning scout" }), { posted: 0, held: 0, dropped: 1 });
});

test("Undo refuses once the idea's task ran and left the board, but takes back one cancelled before it started", async (t) => {
  const { orchestrator, store, ideaMessages, propose } = ideasSetup(t);
  propose();
  const [{ id }] = ideaMessages();
  const { taskId } = orchestrator.resolveIdea(id, "accept");
  await until(() => store.task(taskId)?.state === "waiting");
  orchestrator.cancel(taskId);
  assert.equal(store.task(taskId), null);
  assert.equal(orchestrator.resolveIdea(id, "undo").status, "open");

  const again = orchestrator.resolveIdea(id, "accept");
  await until(() => store.task(again.taskId)?.state === "waiting");
  store.update((current) => ({ ...current, tasks: current.tasks.filter((task) => task.id !== again.taskId) }));
  assert.throws(() => orchestrator.resolveIdea(id, "undo"), /may have run/);
  assert.equal(ideaMessages()[0].idea.status, "accepted");
});

test("the same title in another Project is another idea", (t) => {
  const { orchestrator, propose } = ideasSetup(t);
  const there = () => orchestrator.proposeIdea(IDEA, { source: "follow-up", projectPath: "/p/happiergym", fromTaskId: null });
  assert.equal(propose().status, "posted");
  assert.equal(there().status, "posted");
  assert.equal(there().status, "duplicate");
  assert.equal(propose().status, "duplicate");
});

test("a finished task looks once for follow-ups in a read-only side question, and only while they're on", async (t) => {
  const { store, orchestrator, ideaMessages } = ideasSetup(t, { settings: { ideasFollowUps: true } });
  store.update((current) => ({
    ...current,
    tasks: [
      ...current.tasks,
      {
        id: "t1",
        prompt: "Fix #1702",
        title: "Fix #1702",
        state: "started",
        projectPath: "/p/rdfood",
        sessionId: 3,
        provider: "claude",
        permissionMode: "full",
      },
    ],
  }));
  const asked = [];
  let session = { id: 3 };
  let sideQuestion = false;
  orchestrator.proposeIdea({ ...IDEA, title: "Turned down here" }, { source: "follow-up", projectPath: "/p/rdfood" });
  orchestrator.proposeIdea({ ...IDEA, title: "Elsewhere" }, { source: "follow-up", projectPath: "/p/happiergym" });
  const followUps = createIdeaFollowUps({
    store,
    settings: () => store.read().settings,
    now: () => 5,
    taskOfChat: (chatId) => (chatId === "/p/rdfood#3" ? store.task("t1") : null),
    sessionOf: () => session,
    aside: { ask: async (chatId, prompt, tools) => asked.push([chatId, prompt, tools]), shown: () => sideQuestion },
    ideas: { propose: (input, origin) => orchestrator.proposeIdea(input, origin), titles: orchestrator.ideaTitles },
  });
  session = { id: 3, orchestrator: { blocked: { reason: "Sign in" } } };
  followUps.observe("/p/rdfood#3", { type: "turn-completed" });
  session = { id: 3 };
  sideQuestion = true;
  followUps.observe("/p/rdfood#3", { type: "turn-completed" });
  sideQuestion = false;
  followUps.observe("/p/rdfood#3", { type: "turn-failed" });
  followUps.observe("/p/rdfood#9", { type: "turn-completed" });
  assert.equal(store.task("t1").followUpAt, undefined);

  followUps.observe("/p/rdfood#3", { type: "turn-completed" });
  followUps.observe("/p/rdfood#3", { type: "turn-completed" });
  await until(() => asked.length === 1);
  const [[chatId, prompt, [tool, ...more]]] = asked;
  assert.deepEqual([chatId, more.length], ["/p/rdfood#3", 0]);
  assert.ok(prompt.startsWith(FOLLOW_UP_PROMPT));
  assert.match(prompt, /even in other words:\n- Turned down here$/, "the look knows what Angelo already proposed in this Project");
  assert.equal(store.task("t1").followUpAt, 5);
  assert.deepEqual([tool.name, tool.readOnly], ["orchestrator_propose_idea", true]);

  session = { id: 3, summary: { pullRequests: ["https://github.com/the-ptf/milagre/pull/1702", "push:the-ptf/milagre:fix/sign-in"] } };
  await tool.run(IDEA);
  assert.match(await tool.run({ ...IDEA, title: "A second idea" }), /already proposed/);
  assert.equal(ideaMessages().length, 3, "one look proposes one idea");
  const { text, idea } = ideaMessages().at(-1);
  assert.equal(text, IDEA.text);
  assert.deepEqual([idea.fromTaskId, idea.projectPath, idea.detail, idea.after], ["t1", "/p/rdfood", "SignInSheet.tsx:88", "#1702"]);

  store.update((current) => ({ ...current, settings: normalizeOrchestratorSettings({ ...current.settings, ideasFollowUps: false }) }));
  await assert.rejects(tool.run({ ...IDEA, title: "Another" }), /no longer an Angelo task/);
});

test("a follow-up look that never started is tried again at the task's next completed turn", async (t) => {
  const { store, orchestrator } = ideasSetup(t, { settings: { ideasFollowUps: true } });
  store.update((current) => ({
    ...current,
    tasks: [
      ...current.tasks,
      { id: "t1", prompt: "Fix #1702", title: "Fix #1702", state: "started", projectPath: "/p/rdfood", sessionId: 3, provider: "claude" },
    ],
  }));
  const answers = [null, new Error("closing"), { status: "running" }];
  const asked = [];
  const warn = console.warn;
  console.warn = () => {};
  t.after(() => (console.warn = warn));
  const followUps = createIdeaFollowUps({
    store,
    settings: () => store.read().settings,
    now: () => 5,
    taskOfChat: () => store.task("t1"),
    sessionOf: () => ({ id: 3 }),
    aside: {
      ask: async () => {
        asked.push(1);
        const answer = answers.shift();
        if (answer instanceof Error) throw answer;
        return answer;
      },
      shown: () => false,
    },
    ideas: { propose: (input, origin) => orchestrator.proposeIdea(input, origin), titles: orchestrator.ideaTitles },
  });
  for (const expected of [1, 2, 3]) {
    followUps.observe("/p/rdfood#3", { type: "turn-completed" });
    await until(() => asked.length === expected);
    await until(() => (expected < 3 ? store.task("t1").followUpAt === undefined : store.task("t1").followUpAt === 5));
  }
  followUps.observe("/p/rdfood#3", { type: "turn-completed" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(asked.length, 3, "a look that started isn't repeated");
});
