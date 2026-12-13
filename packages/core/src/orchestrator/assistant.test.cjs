const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { ASSISTANT_TASK_ID } = require("@milagre/shared/orchestrator");
const { createOrchestratorStore } = require("./store.cjs");
const { createAssistant, plainAnswer } = require("./assistant.cjs");

const HOME = "/home/chats";

function setup(t, { answer = "You have two meetings today.", sendError = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "milagre-assistant-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createOrchestratorStore({ file: path.join(dir, "orchestrator.json") });
  const calls = { emptyChats: [], sent: [] };
  const replies = new Map();
  const ports = {
    chatKey: (projectPath, sessionId) => `${projectPath}#${sessionId}`,
    chatsHome: async () => HOME,
    projectWorktree: async () => "main",
    chatExists: async ({ sessionId }) => sessionId === 7,
    emptyChat: async (projectPath, worktreeId, options) => {
      calls.emptyChats.push({ projectPath, worktreeId, options });
      return 7;
    },
    send: async (request) => {
      if (sendError) throw new Error(sendError);
      calls.sent.push(request);
      replies.set(request.clientMessageId, "");
    },
    replyAfter: async (_chat, messageId) => (replies.has(messageId) ? { text: answer, outcome: null } : null),
  };
  const assistant = createAssistant({ store, settings: () => store.read().settings, ports, now: () => 1000 });
  const said = store.addMessage({ role: "user", text: "what's on my calendar today?", pending: true });
  return { store, assistant, calls, said, replies };
}

const settled = () => new Promise((resolve) => setImmediate(resolve));

test("a question opens one hidden Chat in the No project home and its answer becomes the reply", async (t) => {
  const { store, assistant, calls, said } = setup(t);
  await assistant.ask({
    messageId: said.id,
    text: said.text,
    permissionMode: "auto",
    spoken: "en",
    conversation: ["developer: hi"],
    projects: [{ name: "milagre-ade", path: "/code/milagre-ade" }],
  });
  assert.deepEqual(calls.emptyChats, [
    { projectPath: HOME, worktreeId: "main", options: { title: "Angelo", orchestrator: { taskId: ASSISTANT_TASK_ID, hidden: true } } },
  ]);
  assert.deepEqual(store.read().assistant, { projectPath: HOME, sessionId: 7 });
  const [sent] = calls.sent;
  assert.equal(sent.provider, "claude");
  assert.equal(sent.model, "claude-sonnet-5-5");
  assert.equal(sent.permissionMode, "auto");
  assert.equal(sent.body, said.text);
  assert.equal(sent.clientMessageId, said.id);
  assert.match(sent.prompt, /voice call/);
  assert.match(sent.prompt, /developer: hi/);
  assert.match(sent.prompt, /- milagre-ade: \/code\/milagre-ade/);
  assert.equal(store.read().messages.find((message) => message.id === said.id).pending, true, "the message waits for the answer");

  assistant.observe(`${HOME}#7`, { type: "turn-completed" });
  await settled();
  const reply = store.read().messages.find((message) => message.answers === said.id);
  assert.equal(reply.text, "You have two meetings today.");
  assert.equal(store.read().messages.find((message) => message.id === said.id).pending, false);

  const next = store.addMessage({ role: "user", text: "and tomorrow?", pending: true });
  await assistant.ask({ messageId: next.id, text: next.text, permissionMode: "auto" });
  assert.equal(calls.emptyChats.length, 1, "the same Chat answers every question");
});

test("a turn that isn't the question's, a failed turn and a send that fails each end the wait the right way", async (t) => {
  const { store, assistant, said, replies } = setup(t, { answer: "" });
  await assistant.ask({ messageId: said.id, text: said.text, permissionMode: "ask" });
  replies.delete(said.id);
  assistant.observe(`${HOME}#7`, { type: "turn-completed" });
  await settled();
  assert.equal(
    store.read().messages.some((message) => message.answers === said.id),
    false,
    "the owner's own turn in that Chat doesn't answer it",
  );
  replies.set(said.id, "");
  assistant.observe(`${HOME}#7`, { type: "turn-failed", message: "Not logged in" });
  await settled();
  assert.match(store.read().messages.find((message) => message.answers === said.id).text, /Not logged in/);

  const other = setup(t, { sendError: "Claude isn't installed" });
  await other.assistant.ask({ messageId: other.said.id, text: other.said.text, permissionMode: "auto" });
  assert.match(other.store.read().messages.find((message) => message.answers === other.said.id).text, /Claude isn't installed/);
});

test("an approval in the hidden Chat tells the owner once, and the answer still arrives after it", async (t) => {
  const { store, assistant, said } = setup(t);
  const spoken = [];
  await assistant.ask({ messageId: said.id, text: said.text, permissionMode: "ask", rest: (text) => spoken.push(text) });
  assistant.observe(`${HOME}#7`, { type: "permission-request", requestId: "r1", tool: "slack_send_message" });
  assistant.observe(`${HOME}#7`, { type: "permission-request", requestId: "r2", tool: "slack_send_message" });
  const notes = store.read().messages.filter((message) => message.answers === said.id);
  assert.equal(notes.length, 1);
  assert.match(notes[0].text, /your OK to use slack_send_message/);
  assert.deepEqual(spoken, [notes[0].text]);
  assistant.observe(`${HOME}#7`, { type: "turn-completed" });
  await settled();
  assert.equal(store.read().messages.findLast((message) => message.answers === said.id).text, "You have two meetings today.");
  assert.equal(spoken.length, 1, "a call already heard the note, so the late answer isn't read over it");
});

test("a run opens one Chat per Project, in its sidebar, which gets the Orchestrator's tools and answers like the assistant", async (t) => {
  const { store, assistant, calls, said } = setup(t, { answer: "The beta built: version 1.4.0 (48)." });
  const project = { name: "happiergym", path: "/code/happiergym" };
  await assistant.run({ messageId: said.id, text: "build a beta of happiergym", permissionMode: "auto", project });
  assert.deepEqual(calls.emptyChats, [
    { projectPath: project.path, worktreeId: "main", options: { title: "Angelo", orchestrator: { taskId: ASSISTANT_TASK_ID, hidden: false } } },
  ]);
  assert.deepEqual(store.read().runners, { [project.path]: { projectPath: project.path, sessionId: 7 } });
  assert.equal(store.read().assistant, null, "the assistant Chat isn't made for a run");
  const [sent] = calls.sent;
  assert.equal(sent.projectPath, project.path);
  assert.match(sent.prompt, /happiergym \(\/code\/happiergym\)/);
  assert.match(sent.prompt, /orchestrator_send/);
  assert.match(sent.prompt, /execution: true/);
  assert.doesNotMatch(sent.prompt, /they will ask you for a task|Don't start a task/);
  assert.deepEqual(
    assistant.tools(`${project.path}#7`).map((tool) => tool.name),
    ["orchestrator_show", "orchestrator_recall"],
  );
  assert.deepEqual(assistant.tools(`${project.path}#8`), []);
  assistant.observe(`${project.path}#7`, { type: "turn-completed" });
  await settled();
  assert.equal(store.read().messages.find((message) => message.answers === said.id).text, "The beta built: version 1.4.0 (48).");

  const next = store.addMessage({ role: "user", text: "run it again", pending: true });
  await assistant.run({ messageId: next.id, text: next.text, permissionMode: "auto", project });
  assert.equal(calls.emptyChats.length, 1, "the Project's Chat runs every request there");
  assistant.observe(`${project.path}#7`, { type: "turn-failed", message: "xcodebuild exited 65" });
  await settled();
  assert.match(
    store.read().messages.find((message) => message.answers === next.id).text,
    /couldn't run that in happiergym: xcodebuild exited 65\. Open the Angelo Chat in happiergym/,
  );
});

test("a pure code question stays answer-only even when the answer mentions a possible improvement", async (t) => {
  const { store, assistant, calls, said } = setup(t, { answer: "Login and signup each validate credentials. A shared helper could remove duplication." });
  await assistant.ask({ messageId: said.id, text: "How does authentication work?", permissionMode: "auto" });
  assert.match(calls.sent[0].prompt, /Pure questions[\s\S]*answer-only/);
  assistant.observe(`${HOME}#7`, { type: "turn-completed" });
  await settled();
  assert.equal(store.read().tasks.length, 0);
  assert.equal(calls.sent.length, 1);
  assert.match(store.read().messages.find((message) => message.answers === said.id).text, /shared helper/);
});

test("the answer the conversation shows keeps a link's words and drops bare addresses", () => {
  assert.equal(
    plainAnswer("It's 27°C in São Paulo. [The Weather Channel](https://weather.com/pt-PT/br/sao-paulo)\n\nSee https://avisos.inmet.gov.br/ for alerts."),
    "It's 27°C in São Paulo. The Weather Channel\n\nSee for alerts.",
  );
  assert.equal(plainAnswer("Two meetings (www.example.com) today."), "Two meetings today.");
  assert.equal(plainAnswer("O `git log --oneline` rodou."), "O git log --oneline rodou.");
});

test("while the hidden Chat works, the waiting message says what it is doing", async (t) => {
  const { store, assistant, said } = setup(t);
  await assistant.ask({ messageId: said.id, text: said.text, permissionMode: "auto" });
  const status = () => store.read().messages.find((message) => message.id === said.id).status;
  assistant.observe(`${HOME}#7`, { type: "text-delta", text: "Let me" });
  assert.equal(status(), null, "text before any step isn't the answer yet");
  assistant.observe(`${HOME}#7`, { type: "step-started", step: { kind: "search", title: "Searched the web for `calendar api`" } });
  assert.equal(status(), "Searching the web for calendar api…");
  assistant.observe(`${HOME}#7`, { type: "step-started", step: { kind: "other", title: "Used `list_events` from google_calendar" } });
  assert.equal(status(), "Using Google calendar…");
  assistant.observe(`${HOME}#7`, { type: "text-delta", text: "You have" });
  assert.equal(status(), "Writing the answer…");
  assistant.observe(`${HOME}#7`, { type: "turn-completed" });
  await settled();
  assert.equal(status(), null, "the status goes with the wait");
});

test("only the assistant Chat gets the show and recall tools, recall searches the conversation, and what it shows lands under the answer with the answer's sources", async (t) => {
  const { store, assistant, said, replies } = setup(t, { answer: "Two issues are open. [Linear](https://linear.app/x/issue/ENG-1)" });
  await assistant.ask({ messageId: said.id, text: said.text, permissionMode: "auto" });
  assert.deepEqual(assistant.tools(`${HOME}#8`), []);
  const [tool, recallTool] = assistant.tools(`${HOME}#7`);
  assert.equal(tool.name, "orchestrator_show");
  assert.match(await recallTool.run({ query: "calendar today" }), /developer: what's on my calendar today\?/);
  assert.match(await recallTool.run({ query: "kubernetes" }), /Nothing in the conversation/);
  assert.match(
    await tool.run({
      items: [
        { kind: "issue", title: "ENG-1 Passkey", status: "In Progress", url: "https://linear.app/x/issue/ENG-1" },
        { kind: "issue", title: "ENG-2" },
      ],
    }),
    /under your answer/,
  );
  replies.set(said.id, "");
  assistant.observe(`${HOME}#7`, { type: "turn-completed" });
  await settled();
  const reply = store.read().messages.find((message) => message.answers === said.id);
  assert.equal(reply.text, "Two issues are open. Linear");
  assert.deepEqual(reply.cards, [
    { kind: "issue", title: "ENG-1 Passkey", status: "In Progress", url: "https://linear.app/x/issue/ENG-1" },
    { kind: "issue", title: "ENG-2" },
  ]);
  assert.deepEqual(reply.sources, [{ title: "Linear", url: "https://linear.app/x/issue/ENG-1" }]);
});

function stoppable(t) {
  return { ...setup(t), halted: { stopped: [], sentNow: [], removed: [] } };
}

test("stopping the running lookup interrupts its turn, drops its answer and starts the next queued lookup at once", async (t) => {
  const { store, said, halted } = stoppable(t);
  const ports = {
    chatKey: (projectPath, sessionId) => `${projectPath}#${sessionId}`,
    chatsHome: async () => HOME,
    projectWorktree: async () => "main",
    chatExists: async () => true,
    emptyChat: async () => 7,
    send: async () => {},
    replyAfter: async (_chat, messageId) => (messageId === said.id ? { text: "The PR merged.", outcome: "completed" } : { text: "", outcome: null }),
    stop: async (key) => halted.stopped.push(key),
    sendNow: async (key, messageId) => halted.sentNow.push([key, messageId]),
    removeQueued: async (key, messageId) => halted.removed.push([key, messageId]),
  };
  store.update((current) => ({ ...current, assistant: { projectPath: HOME, sessionId: 7 } }));
  const assistant = createAssistant({ store, settings: () => store.read().settings, ports, now: () => 1000 });
  await assistant.ask({ messageId: said.id, text: "how is PR 12?", permissionMode: "auto" });
  const next = store.addMessage({ role: "user", text: "what tasks are running?", pending: true });
  await assistant.ask({ messageId: next.id, text: next.text, permissionMode: "auto" });

  assert.equal(await assistant.stop(said.id), true);
  assert.equal(store.read().messages.find((message) => message.id === said.id).pending, false);
  assert.deepEqual(halted.sentNow, [[`${HOME}#7`, next.id]], "the next lookup jumps the held queue");
  assert.deepEqual(halted.stopped, []);

  assistant.observe(`${HOME}#7`, { type: "turn-cancelled" });
  await settled();
  assert.equal(
    store.read().messages.some((message) => message.answers === said.id),
    false,
    "the stopped lookup's late answer never lands",
  );
  assert.equal(store.read().messages.find((message) => message.id === next.id).pending, true, "the stopped turn's end isn't the next one's");
  assert.equal(await assistant.stop(said.id), false);
});

test("stopping a lone lookup interrupts its Chat, and stopping one still queued only takes it out of the queue", async (t) => {
  const { store, said, halted } = stoppable(t);
  const ports = {
    chatKey: (projectPath, sessionId) => `${projectPath}#${sessionId}`,
    chatsHome: async () => HOME,
    projectWorktree: async () => "main",
    chatExists: async () => true,
    emptyChat: async () => 7,
    send: async () => {},
    replyAfter: async () => ({ text: "Two tasks are running.", outcome: "completed" }),
    stop: async (key) => halted.stopped.push(key),
    sendNow: async (key, messageId) => halted.sentNow.push([key, messageId]),
    removeQueued: async (key, messageId) => halted.removed.push([key, messageId]),
  };
  store.update((current) => ({ ...current, assistant: { projectPath: HOME, sessionId: 7 } }));
  const assistant = createAssistant({ store, settings: () => store.read().settings, ports, now: () => 1000 });
  await assistant.ask({ messageId: said.id, text: said.text, permissionMode: "auto" });
  const queued = store.addMessage({ role: "user", text: "and the PRs?", pending: true });
  await assistant.ask({ messageId: queued.id, text: queued.text, permissionMode: "auto" });

  await assistant.stop(queued.id);
  assert.deepEqual(halted.removed, [[`${HOME}#7`, queued.id]]);
  assert.deepEqual(halted.stopped, []);
  assistant.observe(`${HOME}#7`, { type: "turn-completed" });
  await settled();
  assert.equal(store.read().messages.find((message) => message.answers === said.id)?.text, "Two tasks are running.");

  const lone = store.addMessage({ role: "user", text: "how is PR 12?", pending: true });
  await assistant.ask({ messageId: lone.id, text: lone.text, permissionMode: "auto" });
  await assistant.stop(lone.id);
  assert.deepEqual(halted.stopped, [`${HOME}#7`]);
});
