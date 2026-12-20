const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { ASSISTANT_TASK_ID } = require("@milagre/shared/orchestrator");
const { createOrchestratorStore } = require("./store.cjs");
const { createAssistant, plainAnswer } = require("./assistant.cjs");
const { createCallTimings } = require("./call-timings.cjs");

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

function steeringChat(t, { callTimings = null } = {}) {
  const { replyAfter } = require("../linked-tools.cjs");
  const { store } = setup(t);
  const transcript = [];
  const sends = [];
  const halted = { stopped: [], removed: [], queued: new Set(), behind: new Set(), slow: new Map() };
  const angelo = createAssistant({
    store,
    settings: () => store.read().settings,
    now: () => 1000,
    callTimings,
    ports: {
      chatKey: (projectPath, sessionId) => `${projectPath}#${sessionId}`,
      chatsHome: async () => HOME,
      projectWorktree: async () => "main",
      chatExists: async () => true,
      emptyChat: async () => 7,
      send: async (request) => {
        sends.push(request);
        await halted.slow.get(request.body);
        transcript.push({ session_id: 7, role: "user", body: request.body, clientMessageId: request.clientMessageId });
      },
      replyAfter: async (_chat, messageId) => replyAfter(transcript, 7, messageId),
      interruptTurn: async (key, messageId) => {
        if (halted.idle || (halted.owner ?? messageId) !== messageId) return false;
        halted.stopped.push(key);
        return true;
      },
      queued: async (_key, messageId) => halted.queued.has(messageId) || halted.behind.has(messageId),
      removeQueued: async (key, messageId) => {
        if (!halted.queued.has(messageId)) return false;
        halted.removed.push([key, messageId]);
        return true;
      },
    },
  });
  const message = (id) => store.read().messages.find((item) => item.id === id);
  return {
    store,
    angelo,
    sends,
    halted,
    reply: (body, outcome = null) => transcript.push({ session_id: 7, role: "assistant", body, ...(outcome ? { outcome } : {}) }),
    answerTo: (id) => store.read().messages.find((item) => item.answers === id)?.text,
    message,
    ask: async (text, extra = {}) => {
      const said = store.addMessage({ role: "user", text, pending: true, ...extra });
      void angelo.ask({ messageId: said.id, text, permissionMode: "auto", spoken: extra.call ? "en" : null });
      await settled();
      return said;
    },
    endTurn: async (type = "turn-completed") => {
      angelo.observe(`${HOME}#7`, { type });
      await settled();
      await settled();
    },
  };
}

test("a question asked while a lookup runs steers the Chat, and the interrupted question is asked again and answered", async (t) => {
  const { sends, reply, answerTo, message, ask, endTurn } = steeringChat(t);
  const model = await ask("which model are you using?", { call: "call-1" });
  reply("Checking the routing settings.");
  const calendar = await ask("what's on my calendar today?", { call: "call-1" });

  assert.equal(sends[1].delivery, "now", "the new message steers the running turn");
  assert.match(sends[1].prompt, /which model are you using\?/, "the steered turn knows the earlier question is still open");
  assert.equal(message(model.id).status, "Coming back to this after your newer message…");

  reply("Two meetings today, the first at 10.", "completed");
  await endTurn();
  assert.equal(answerTo(calendar.id), "Two meetings today, the first at 10.");
  assert.equal(answerTo(model.id), undefined, "the earlier question isn't answered with the calendar");
  assert.equal(message(model.id).pending, true, "the earlier question stays open");

  const again = sends[2];
  assert.equal(again.body, "which model are you using?", "nobody had to repeat it");
  assert.equal(again.clientMessageId, `${model.id}:again-1`);
  assert.equal(again.delivery, "now");
  assert.equal(again.notTyped, true);
  assert.match(again.prompt, /^A later message interrupted you/);

  reply("I'm routing on Codex and answering lookups on Claude Sonnet.", "completed");
  await endTurn();
  assert.equal(answerTo(model.id), "I'm routing on Codex and answering lookups on Claude Sonnet.");
  assert.equal(message(model.id).pending, false);
  assert.equal(sends.length, 3);
});

test("when the steered reply already answered the interrupted question, asking it again adds no second answer", async (t) => {
  const lines = [];
  const callTimings = createCallTimings({ now: () => 1000, log: (line) => lines.push(line) });
  const { store, sends, reply, answerTo, message, ask, endTurn } = steeringChat(t, { callTimings });
  const model = await ask("which model are you using?");
  callTimings.begin(model.id);
  reply("Checking the routing settings.");
  const readme = await ask("what does the README say?");
  callTimings.begin(readme.id);
  reply("You're on Claude Sonnet. The README says it's a scratch project.", "completed");
  await endTurn();
  assert.equal(answerTo(readme.id), "You're on Claude Sonnet. The README says it's a scratch project.");
  assert.match(sends[2].prompt, /reply with only ANSWERED_ABOVE/);

  reply("ANSWERED_ABOVE.", "completed");
  await endTurn();
  assert.equal(answerTo(model.id), undefined);
  assert.equal(message(model.id).pending, false, "the question no longer waits");
  assert.equal(lines.length, 2, "the question answered above still closes its call timing");
  assert.equal(store.read().messages.filter((item) => item.role === "bot").length, 1);
});

test("a stopped turn doesn't ask the interrupted question again", async (t) => {
  const { sends, reply, answerTo, ask, endTurn } = steeringChat(t);
  const first = await ask("which model are you using?");
  await ask("and the calendar?");
  reply("", "cancelled");
  await endTurn("turn-cancelled");
  assert.equal(sends.length, 2);
  assert.match(answerTo(first.id), /it was stopped/);
});

test("stopping a lone lookup interrupts its Chat, its late answer never lands and the next question is answered", async (t) => {
  const { angelo, sends, halted, reply, answerTo, message, ask, endTurn } = steeringChat(t);
  const pr = await ask("how is PR 12?", { call: "call-1" });
  assert.equal(await angelo.stop(pr.id), true);
  assert.deepEqual(halted.stopped, [`${HOME}#7`]);
  assert.equal(message(pr.id).pending, false);

  const tasks = await ask("what tasks are running?", { call: "call-1" });
  reply("The PR merged.");
  await endTurn("turn-cancelled");
  assert.equal(answerTo(pr.id), undefined, "the stopped lookup's late answer never lands");
  assert.equal(message(tasks.id).pending, true, "the stopped turn's end isn't the next question's");

  reply("Two tasks are running.", "completed");
  await endTurn();
  assert.equal(answerTo(tasks.id), "Two tasks are running.");
  assert.equal(sends.length, 2);
  assert.equal(await angelo.stop(pr.id), false);
});

test("stopping a lookup a newer question steered past leaves the turn to the newer one and never asks it again", async (t) => {
  const { angelo, sends, halted, reply, answerTo, message, ask, endTurn } = steeringChat(t);
  const pr = await ask("how is PR 12?");
  reply("Checking the PR.");
  const tasks = await ask("what tasks are running?");
  await angelo.stop(pr.id);
  assert.deepEqual(halted.stopped, [], "the newer question still needs the turn");
  assert.equal(message(pr.id).pending, false);

  reply("Two tasks are running.", "completed");
  await endTurn();
  assert.equal(answerTo(tasks.id), "Two tasks are running.");
  assert.equal(answerTo(pr.id), undefined);
  assert.equal(sends.length, 2, "the stopped question isn't asked again");
});

test("stopping a lookup still in its Chat's queue only takes it out of the queue", async (t) => {
  const { angelo, halted, message, ask } = steeringChat(t);
  const pr = await ask("how is PR 12?");
  halted.queued.add(pr.id);
  await angelo.stop(pr.id);
  assert.deepEqual(halted.removed, [[`${HOME}#7`, pr.id]]);
  assert.deepEqual(halted.stopped, []);
  assert.equal(message(pr.id).pending, false);
});

test("stopping a lookup interrupts its turn when the newer question only waits behind it, and the newer one is answered", async (t) => {
  const { angelo, halted, reply, answerTo, message, ask, endTurn } = steeringChat(t);
  const pr = await ask("how is PR 12?");
  const tasks = await ask("what tasks are running?");
  halted.behind.add(tasks.id);
  await angelo.stop(pr.id);
  assert.deepEqual(halted.stopped, [`${HOME}#7`], "nothing joined the stopped turn, so it doesn't run on");

  await endTurn("turn-cancelled");
  assert.equal(message(tasks.id).pending, true);
  reply("Two tasks are running.", "completed");
  await endTurn();
  assert.equal(answerTo(tasks.id), "Two tasks are running.");
  assert.equal(answerTo(pr.id), undefined);
});

test("stopping a lookup interrupts its turn while the newer question's send still waits for that turn to end", async (t) => {
  const { angelo, halted, ask } = steeringChat(t);
  const pr = await ask("how is PR 12?");
  let release;
  halted.slow.set("what tasks are running?", new Promise((resolve) => (release = resolve)));
  await ask("what tasks are running?");
  await angelo.stop(pr.id);
  assert.deepEqual(halted.stopped, [`${HOME}#7`]);
  release();
});

test("stopping a lookup never interrupts a turn the owner started in the same Chat", async (t) => {
  const { angelo, halted, message, ask } = steeringChat(t);
  const pr = await ask("how is PR 12?");
  halted.owner = "owner-message";
  await angelo.stop(pr.id);
  assert.deepEqual(halted.stopped, [], "the running turn is the owner's");
  assert.equal(message(pr.id).pending, false, "the lookup still stops waiting");
  const tasks = await ask("what tasks are running?");
  halted.owner = tasks.id;
  await angelo.stop(tasks.id);
  assert.deepEqual(halted.stopped, [`${HOME}#7`]);
});

test("stopping a lookup with no turn running interrupts nothing, and the next turn's end still answers the next question", async (t) => {
  const { angelo, halted, reply, answerTo, message, ask, endTurn } = steeringChat(t);
  const pr = await ask("how is PR 12?");
  halted.idle = true;
  await angelo.stop(pr.id);
  assert.deepEqual(halted.stopped, []);
  assert.equal(message(pr.id).pending, false);
  halted.idle = false;
  const tasks = await ask("what tasks are running?");
  reply("Two tasks are running.", "completed");
  await endTurn();
  assert.equal(answerTo(tasks.id), "Two tasks are running.");
});
