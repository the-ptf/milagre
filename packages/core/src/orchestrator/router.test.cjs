const assert = require("node:assert/strict");
const test = require("node:test");
const { namedProject, partialReply, routeTask } = require("./router.cjs");

test("the reply is read out of a JSON answer while it is still being written", () => {
  assert.equal(partialReply('{"intent": "chat", "rep'), "");
  assert.equal(partialReply('{"intent": "chat", "reply": "Two tasks need you. The'), "Two tasks need you. The");
  assert.equal(partialReply('{"intent":"chat","reply":"He said \\"go\\".\\nOk'), 'He said "go".\nOk');
  assert.equal(partialReply('{"reply": "Você tem \\u00e9 tudo", "task": null}'), "Você tem é tudo");
  assert.equal(partialReply('{"reply": "Cut at a backslash \\'), "Cut at a backslash ");
});

test("on a call the streamed reply drops sentences with links, like the final reply", async () => {
  const drafts = [];
  const answer = '{"intent": "chat", "reply": "Two tasks need you. See https://github.com/x/pull/1 for the PR. Want me to start?"}';
  const call = async ({ onText }) => {
    onText?.(answer.slice(0, 60));
    onText?.(answer);
    return answer;
  };
  const route = await routeTask({
    prompt: "what needs me?",
    projects: [{ path: "/p", name: "p" }],
    roles: [{ id: "build", enabled: true }],
    call,
    spoken: "en",
    onReply: (draft) => drafts.push(draft),
  });
  assert.equal(route.reply, "Two tasks need you. Want me to start?");
  assert.deepEqual(drafts.at(-1), { text: "Two tasks need you. Want me to start?", closed: true });
  assert.ok(drafts.every((draft) => !draft.text.includes("github.com")));
});

test("a reply is whole once its closing quote arrives, before the fields after it, except a followup's", async () => {
  const draftsFor = async (intent) => {
    const open = `{"intent": "${intent}", "reply": "Sent to Dark mode`;
    const drafts = [];
    await routeTask({
      prompt: "use the system setting",
      projects: [{ path: "/p", name: "p" }],
      roles: [{ id: "build", enabled: true }],
      call: async ({ onText }) => {
        onText?.(open);
        onText?.(`${open}.", "task": `);
        return null;
      },
      onReply: (draft) => drafts.push(draft),
    });
    return drafts;
  };
  assert.deepEqual(await draftsFor("chat"), [
    { text: "Sent to Dark mode", closed: false },
    { text: "Sent to Dark mode.", closed: true },
  ]);
  assert.deepEqual((await draftsFor("followup")).at(-1), { text: "Sent to Dark mode.", closed: false });
});

test("a question that needs a look elsewhere routes to the assistant Chat with a one-line lead", async () => {
  const route = await routeTask({
    prompt: "anything from Ana in Slack today?",
    projects: [{ path: "/p", name: "p" }],
    roles: [{ id: "build", enabled: true }],
    call: async () => JSON.stringify({ intent: "assist", reply: "Checking Slack.", task: null, project: null }),
  });
  assert.equal(route.intent, "assist");
  assert.equal(route.reply, "Checking Slack.");
});

test("@project: decides the Project of a task or a run, and turns a lookup into a run there; a chat reply stays a reply", async () => {
  const projects = [
    { path: "/a", name: "milagre-ade" },
    { path: "/b", name: "happiergym" },
  ];
  const route = (answer, prompt = "check the relay health in @project:milagre-ade") =>
    routeTask({ prompt, projects, roles: [{ id: "build", enabled: true }], call: async () => JSON.stringify(answer) });
  const task = await route({ intent: "task", project: "/b", title: "Relay", prompt: "x", summary: "y", confidence: 0.9 });
  assert.deepEqual([task.intent, task.projectPath, task.reason], ["task", "/a", "You named it"]);
  const lookup = await route({ intent: "assist", reply: "Checking." });
  assert.deepEqual([lookup.intent, lookup.projectPath], ["run", "/a"]);
  const chat = await route({ intent: "chat", reply: "It's fine." });
  assert.equal(chat.intent, "chat");
  const offline = await routeTask({ prompt: "fix @project:happiergym", projects, roles: [{ id: "build", enabled: true }], call: null });
  assert.equal(offline.projectPath, "/b", "the keyword fallback honors the mention too");
});

test("a request to run something in a Project routes to that Project, and with no Project fitting it becomes a task", async () => {
  const projects = [
    { path: "/a", name: "milagre-ade" },
    { path: "/b", name: "happiergym" },
  ];
  const route = (answer) =>
    routeTask({ prompt: "build a beta of happiergym", projects, roles: [{ id: "build", enabled: true }], call: async () => JSON.stringify(answer) });
  const run = await route({ intent: "run", reply: "Building a beta of happiergym.", project: "/b" });
  assert.equal(run.intent, "run");
  assert.equal(run.projectPath, "/b");
  assert.equal(run.reply, "Building a beta of happiergym.");
  const unsure = await route({ intent: "run", reply: "Building a beta.", project: null });
  assert.equal(unsure.intent, "task");
});

test("a chat reply that asks the developer to pick carries the choices; a plain chat reply has none", async () => {
  const projects = [
    { path: "/a", name: "milagre-ade" },
    { path: "/b", name: "happiergym" },
  ];
  const route = (answer, prompt = "what was merged in the last 24 hours?") =>
    routeTask({ prompt, projects, roles: [{ id: "build", enabled: true }], call: async () => JSON.stringify(answer) });
  const asked = await route({
    intent: "chat",
    reply: "Do you mean the PRs from tasks I started, or every PR?",
    question: {
      text: "Which PRs?",
      options: [
        { label: "Tasks you started", description: "Only PRs from my tasks." },
        { label: "All PRs", description: "Every PR merged in your Projects." },
      ],
    },
  });
  assert.equal(asked.intent, "chat");
  assert.equal(asked.reply, "Do you mean the PRs from tasks I started, or every PR?");
  assert.deepEqual(asked.choices, ["Tasks you started", "All PRs"]);
  const spoken = await route({ intent: "chat", reply: "Do you mean PRs from my tasks or all PRs?", question: null });
  assert.deepEqual(spoken.choices, ["PRs from Angelo's tasks", "All PRs"]);
  const guess = { intent: "chat", reply: "Three PRs merged today.", question: null };
  assert.deepEqual((await route(guess)).choices, ["PRs from Angelo's tasks", "All PRs"]);
  const plain = await route(guess, "Which of your tasks have merged PRs?");
  assert.deepEqual(plain.choices, []);
  const onlyQuestion = await route({
    intent: "chat",
    reply: "",
    question: { text: "Which PRs?", options: [{ label: "Tasks you started" }, { label: "All PRs" }] },
  });
  assert.equal(onlyQuestion.reply, "Which PRs?");
});

test("a scope selection stays in Angelo's Chat while attachments and requested files retain task routing", async () => {
  const options = { projects: [{ path: "/a", name: "milagre" }], roles: [{ id: "build", enabled: true }] };
  const task = async () => JSON.stringify({ intent: "task", project: "/a", title: "Write the report" });
  for (const call of [null, task]) {
    const output = await routeTask({ ...options, call, prompt: "List merged PRs in a new markdown file" });
    assert.equal(output.intent, "task");
    for (const attachment of [{ photos: 1 }, { videos: 1 }]) {
      const attached = await routeTask({ ...options, ...attachment, call, answeredPrScope: true, prompt: "All PRs" });
      assert.equal(attached.intent, "task");
    }
  }
  const selected = await routeTask({
    ...options,
    prompt: "Which PRs merged in @project:milagre?",
    answeredPrScope: true,
    tasks: ["other | Other task | started | milagre"],
    call: async () => JSON.stringify({ intent: "followup", task: "other" }),
  });
  assert.equal(selected.intent, "assist");
  assert.equal(selected.lookupProject.path, "/a");
});

test("a message that names one Project is routed with only that Project's tasks", async () => {
  const projects = [
    { path: "/a", name: "milagre-ade" },
    { path: "/b", name: "rd-bankline" },
  ];
  assert.equal(namedProject("which PRs can we merge? I'm speaking about Milagre.", projects)?.name, "milagre-ade");
  assert.equal(namedProject("o que precisa de mim no rd-bankline?", projects)?.name, "rd-bankline");
  assert.equal(namedProject("what needs me in rd?", projects), null);
  assert.equal(namedProject("milagre and rd-bankline", projects), null);
  let prompt = "";
  await routeTask({
    prompt: "what needs me in milagre?",
    projects,
    roles: [{ id: "build", enabled: true }],
    tasks: ["t1 | Dark mode | needs you | rd-bankline | claude", "t2 | Notifications | working | milagre-ade | claude"],
    call: async (request) => {
      prompt = request.prompt;
      return JSON.stringify({ intent: "chat", reply: "One is working.", tasks: ["t2"] });
    },
  });
  assert.match(prompt, /t2 \| Notifications/);
  assert.doesNotMatch(prompt, /Dark mode/);
});

test("what was asked and answered before reaches the router as earlier answers, with the whole recent conversation", async () => {
  let prompt = "";
  await routeTask({
    prompt: "which passkey providers do we support again?",
    projects: [{ path: "/a", name: "milagre-ade" }],
    roles: [{ id: "build", enabled: true }],
    conversation: Array.from({ length: 14 }, (_, index) => `developer: line ${index}`),
    earlier: ["2026-11-01 developer: which passkey providers do we support?", "2026-11-01 you: Apple and Google."],
    call: async (request) => {
      prompt = request.prompt;
      return JSON.stringify({ intent: "chat", reply: "Apple and Google, as before.", tasks: [] });
    },
  });
  assert.match(prompt, /<earlier>\n2026-11-01 developer: which passkey providers do we support\?\n2026-11-01 you: Apple and Google\.\n<\/earlier>/);
  assert.match(prompt, /developer: line 0\n/);
});

test("a router without the schema that gives a check as `command` still gives the brief a rule", async () => {
  const answer = {
    intent: "task",
    reply: "On it.",
    project: "/p",
    role: "build",
    title: "README run line",
    reason: "README",
    confidence: 0.9,
    summary: "Say how to run the notes script.",
    assumptions: [],
    checks: [
      { expect: "exits 0", command: "test -f README.md" },
      { kind: "look", text: "README.md says how to run the notes script", expect: "the line" },
    ],
    prompt: "Add a line to README.md.",
    question: null,
  };
  const route = await routeTask({
    prompt: "add a run line to the README",
    projects: [{ path: "/p", name: "p" }],
    roles: [{ id: "build", enabled: true }],
    call: async () => JSON.stringify(answer),
  });
  assert.deepEqual(route.brief.checks, [
    { kind: "rule", text: "test -f README.md", expect: "exits 0" },
    { kind: "look", text: "README.md says how to run the notes script", expect: "the line" },
  ]);
});

test("a router model that fails or never answers falls back to keywords and says why, short", async () => {
  const projects = [{ path: "/a", name: "milagre-ade", hints: "agents" }];
  const route = (call, timeoutMs) => routeTask({ prompt: "fix the agents list", projects, roles: [{ id: "build", enabled: true }], call, timeoutMs });
  const unauthorized = await route(async () => {
    throw new Error("unexpected status 401 Unauthorized: Missing bearer or basic authentication in header, url: https://api.openai.com/v1/responses");
  });
  assert.equal(unauthorized.by, "keywords");
  assert.equal(unauthorized.projectPath, "/a");
  assert.equal(unauthorized.failed, "it isn't signed in");
  assert.equal(
    (
      await route(async () => {
        throw new Error("no account is signed in");
      })
    ).failed,
    "no account is signed in",
  );
  assert.equal((await route(async () => "not json")).failed, "its answer wasn't readable");
  assert.equal((await route(() => new Promise(() => {}), 5)).failed, "it took too long");
  assert.equal((await route(async () => JSON.stringify({ intent: "chat", reply: "Hi." }))).failed, undefined);
});
