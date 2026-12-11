const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { createRuntime } = require("./runtime.cjs");
const { PendingQuestions } = require("./agents/questions.cjs");
const { runTool } = require("./linked-tools.cjs");
const { waitUntil } = require("./agents/test-helpers.cjs");

async function family(t) {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "runtime-subchat-done-")));
  const project = path.join(directory, "project");
  await fs.mkdir(project);
  execFileSync("git", ["init", "-qb", "main", project]);
  execFileSync("git", [
    "-C",
    project,
    "-c",
    "user.name=T",
    "-c",
    "user.email=t@e.test",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "--allow-empty",
    "-qm",
    "Initial",
  ]);
  const sessions = [];
  const runtime = createRuntime({
    dataDir: path.join(directory, "data"),
    cwd: project,
    localMcpClients: { home: path.join(directory, "home"), env: {}, platform: "darwin" },
    worktreeRoot: path.join(directory, "worktrees"),
    chatsHome: path.join(directory, "chats"),
    environmentReady: Promise.resolve(),
    titleModels: {},
    agentCli: async () => ({ command: "fixture" }),
    createSession(provider, options) {
      const session = {
        provider,
        options,
        turns: [],
        turnActive: false,
        questions: new PendingQuestions(options.emit),
        answerQuestion: (requestId, answers) => session.questions.answer(requestId, answers),
        respondToPermission: () => false,
        startTurn: async (request) => {
          session.turns.push(request);
          session.turnActive = true;
          options.emit({ type: "turn-started", turnId: `turn-${session.turns.length}` });
          return { turnId: `turn-${session.turns.length}` };
        },
        end: (text = "Finished it.", type = "turn-completed") => {
          session.turnActive = false;
          options.emit({ type: "text-delta", messageId: `m${session.turns.length}`, text });
          options.emit({ type, ...(type === "turn-failed" ? { message: "It broke." } : {}) });
        },
        close: async () => session.questions.cancelAll(),
        interrupt: async () => {
          session.turnActive = false;
          options.emit({ type: "turn-cancelled" });
        },
      };
      sessions.push(session);
      return session;
    },
  });
  t.after(async () => {
    await runtime.close();
    await fs.rm(directory, { recursive: true, force: true });
  });
  const opened = await runtime.openProject(project);
  const parentId = Object.values(opened.state.sessions)[0].id;
  const parentKey = `${project}#${parentId}`;
  await runtime.invoke("chat:send", [
    { projectPath: project, sessionId: parentId, body: "Split the work", provider: "claude", model: "fixture", permissionMode: "full" },
  ]);
  await waitUntil(() => sessions[0]?.turns.length === 1);
  const parent = sessions[0];
  const stateOf = () => runtime.snapshot().projects[0].state;
  const runOf = (chatId) => runtime.snapshot().runs.runs[chatId];
  const delegate = (chat, message) =>
    runTool(
      parent.options.linked.tools.find((item) => item.name === "delegate"),
      { worktree: project, chat, message },
    );
  const subchats = async (count) => {
    const made = [];
    for (let index = 0; index < count; index++) {
      await delegate("new", `Part ${index + 1}`);
      await waitUntil(() => sessions[made.length + 1]?.turns.length === 1);
      const session = sessions[made.length + 1];
      made.push({ session, key: session.options.chatId ?? null });
    }
    const children = Object.values(stateOf().sessions)
      .filter((session) => session.parent === parentId)
      .sort((a, b) => a.id - b.id);
    assert.equal(children.length, count, "each Delegation made a Subchat");
    return made.map((entry, index) => ({ ...entry, id: children[index].id, key: `${project}#${children[index].id}` }));
  };
  const session = (id) => stateOf().sessions[id];
  const reports = () => stateOf().messages.filter((message) => message.session_id === parentId && message.context?.kind === "delegation-report");
  return { runtime, project, parent, parentId, parentKey, subchats, delegate, session, reports, runOf };
}

test("finished Subchats move to Done by themselves; working, waiting and failed ones don't", async (t) => {
  const f = await family(t);
  const [first, second, working, asking, failing] = await f.subchats(5);
  f.parent.end("Handed it out.");
  await waitUntil(() => !f.runOf(f.parentKey));

  first.session.end("Part 1 is in.");
  second.session.end("Part 2 is in.");
  await waitUntil(() => f.session(first.id).done_at && f.session(second.id).done_at, { timeoutMs: 10000 });

  let answered;
  asking.session.questions.add(
    {
      requestId: "q1",
      questions: [{ id: "0", header: "", question: "Which route?", options: [{ label: "/a" }], multiSelect: false, allowOther: true, secret: false }],
    },
    (outcome, answers) => (answered = { outcome, answers }),
  );
  await waitUntil(() => f.runOf(asking.key)?.questions?.length === 1);
  failing.session.end("Half of part 5.", "turn-failed");
  await waitUntil(() => f.reports().length === 3, { timeoutMs: 10000 });

  assert.equal(f.session(working.id).done_at, undefined, "a Subchat still working isn't Done");
  assert.equal(f.session(asking.id).done_at, undefined, "a Subchat waiting on the user isn't Done");
  assert.equal(f.session(failing.id).done_at, undefined, "a failed Subchat stays failed, not Done");
  assert.equal(f.session(f.parentId).done_at, undefined, "the parent isn't a Subchat and stays open");

  await f.runtime.invoke("agent:answer-question", [{ chatId: asking.key, requestId: "q1", answers: { 0: ["/a"] }, summary: "Which route?: /a" }]);
  await waitUntil(() => answered);
  asking.session.end("Used /a.");
  working.session.end("Part 3 is in.");
  await waitUntil(() => f.session(asking.id).done_at && f.session(working.id).done_at, { timeoutMs: 10000 });
  assert.equal(f.session(failing.id).done_at, undefined);
});

test("a Done Subchat that gets another Delegation leaves Done, and goes back once it finishes", async (t) => {
  const f = await family(t);
  const [child] = await f.subchats(1);
  child.session.end("Part 1 is in.");
  await waitUntil(() => f.session(child.id).done_at, { timeoutMs: 10000 });

  await f.delegate(child.key, "One more thing");
  await waitUntil(() => child.session.turns.length === 2);
  await waitUntil(() => f.session(child.id).done_at === undefined);
  child.session.end("Did the one more thing.");
  await waitUntil(() => f.session(child.id).done_at, { timeoutMs: 10000 });
});
