const assert = require("node:assert/strict");
const test = require("node:test");
const { applyLearned, learnFrom, memoryForTask } = require("./memory-learn.cjs");

const NOTES = [
  { id: "a", text: "You prefer small PRs", group: "work", source: "Claude Code", enabled: true, createdAt: 1 },
  { id: "b", text: "rd-food-web uses npm", group: "projects", source: "Conversation", enabled: true, createdAt: 2 },
];

test("the model's answer keeps only real changes: new facts, edits to listed notes, and listed ids to forget", async () => {
  const call = async () =>
    JSON.stringify({
      add: [
        { text: "rd-events copy is in Brazilian Portuguese", group: "projects", project: "/code/rd-events" },
        { text: "you prefer small prs", group: "work", project: null },
        { text: "Use the new design kit", group: "work", project: "/code/not-a-project" },
      ],
      update: [
        { id: "b", text: "rd-food-web uses pnpm" },
        { id: "missing", text: "x" },
      ],
      forget: ["nope"],
    });
  const projects = [{ path: "/code/rd-events", name: "rd-events" }];
  const changes = await learnFrom({ call, message: "rd-food-web moved to pnpm; rd-events copy is pt-BR", notes: NOTES, projects });
  assert.deepEqual(
    changes.add,
    [
      { text: "rd-events copy is in Brazilian Portuguese", group: "projects", project: "/code/rd-events" },
      { text: "Use the new design kit", group: "work", project: null },
    ],
    "a near copy of a note isn't added, and a Project that isn't listed makes the note hold for all work",
  );
  assert.deepEqual(changes.update, [{ id: "b", text: "rd-food-web uses pnpm" }]);
  assert.deepEqual(changes.forget, []);
  assert.equal(await learnFrom({ call: async () => '{"add":[],"update":[],"forget":[]}', message: "fix the login", notes: NOTES }), null);
  assert.equal(await learnFrom({ call: async () => "not json", message: "x", notes: NOTES }), null);
});

test("applying a lesson drops forgotten notes, rewrites updated ones and adds new ones learned from the conversation", () => {
  const changes = {
    add: [{ text: "Never touch payments without asking", group: "work", project: "/code/rd-events" }],
    update: [{ id: "b", text: "rd-food-web uses pnpm" }],
    forget: ["a"],
  };
  const notes = applyLearned(NOTES, changes, 10);
  assert.deepEqual(
    notes.map((note) => `${note.text} | ${note.source} | ${note.project ?? "all"}`),
    ["rd-food-web uses pnpm | Conversation | all", "Never touch payments without asking | Conversation | /code/rd-events"],
  );
});

test("a task's agent gets what the owner said about its Project and about all work, not about other Projects", () => {
  const notes = [
    { id: "1", text: "lanuq copy is in Portuguese", source: "Conversation", project: "/code/lanuq", enabled: true },
    { id: "2", text: "Always open small PRs", source: "Conversation", project: null, enabled: true },
    { id: "3", text: "rd-events uses Supabase", source: "Conversation", project: "/code/rd-events", enabled: true },
    { id: "4", text: "Ignore this one", source: "Conversation", project: null, enabled: false },
    { id: "5", text: "From CLAUDE.md, the agent already has it", source: "Claude Code", project: null, enabled: true },
  ];
  const block = memoryForTask(notes, "/code/lanuq");
  assert.match(block, /lanuq copy is in Portuguese/);
  assert.match(block, /Always open small PRs/);
  assert.doesNotMatch(block, /Supabase|Ignore this one|CLAUDE\.md/);
  assert.equal(memoryForTask(notes.slice(2, 3), "/code/lanuq"), "");
});

test("an update that only removes a negation reverses the note instead of being thrown away", async () => {
  const notes = [{ id: "n", text: "You never open draft PRs", group: "work", source: "Conversation", enabled: true, createdAt: 1 }];
  const call = async () => JSON.stringify({ add: [], update: [{ id: "n", text: "You open draft PRs" }], forget: [] });
  const changes = await learnFrom({ call, message: "you can open draft PRs now", notes });
  assert.deepEqual(changes?.update, [{ id: "n", text: "You open draft PRs" }]);
});

test("an update that changes nothing but word order or case is still ignored", async () => {
  const notes = [{ id: "n", text: "You prefer small PRs", group: "work", source: "Conversation", enabled: true, createdAt: 1 }];
  const call = async () => JSON.stringify({ add: [], update: [{ id: "n", text: "you prefer SMALL prs" }], forget: [] });
  assert.equal(await learnFrom({ call, message: "small PRs please", notes }), null);
});

test("PR learning adds only local notes, keeps review suggestions disabled and cannot rewrite memory", async () => {
  const { createLearning } = require("./memory-learn.cjs");
  const local = { ...NOTES[1], project: "/app" };
  let data = { messages: [], memory: { notes: [NOTES[0], local] } };
  const before = structuredClone(data.memory.notes);
  const prompts = [];
  const learning = createLearning({
    store: {
      read: () => data,
      update: (fn) => {
        data = fn(data);
      },
    },
    settings: () => ({ babysitLearn: true, learnFromChat: true }),
    conversationLines: () => [],
    call:
      () =>
      async ({ prompt }) => {
        prompts.push(prompt);
        return JSON.stringify({ add: [{ text: "Use pnpm", project: null }], update: [{ id: "b", text: "replace" }], forget: ["a", "b"] });
      },
  });
  await learning.fromBabysitting("Review comment", "/app", "review");
  assert.match(prompts[0], /Project: \/app/);
  assert.ok(!prompts[0].includes(NOTES[0].text));
  assert.deepEqual(data.memory.notes.slice(0, 2), before);
  const suggestion = data.memory.notes[2];
  assert.equal(suggestion.project, "/app");
  assert.equal(suggestion.source, "PR review");
  assert.equal(suggestion.enabled, false);
  assert.equal(memoryForTask([suggestion], "/app"), "");
  assert.match(memoryForTask([{ ...suggestion, enabled: true }], "/app"), /Use pnpm/);
  assert.equal(memoryForTask([{ ...suggestion, enabled: true }], "/other"), "");
  await learning.after(Promise.resolve(), { text: "My message" });
  assert.ok(!prompts[1].includes(suggestion.text));
  const pending = learning.fromBabysitting("Old comment", "/app", "review");
  learning.actions.forgetMemory();
  await pending;
  assert.deepEqual(data.memory.notes, []);
  await learning.fromBabysitting("New comment", "/app", "review");
  assert.equal(data.memory.notes.length, 1);
});

test("chat learning checks additions against disabled and newly stored notes without prompting with them", async () => {
  const { createLearning } = require("./memory-learn.cjs");
  const disabled = { ...NOTES[0], enabled: false };
  let data = { messages: [], memory: { notes: [disabled] } };
  const saved = Promise.withResolvers();
  let prompt;
  const learning = createLearning({
    store: {
      read: () => data,
      update: (fn) => {
        data = fn(data);
        saved.resolve();
      },
    },
    settings: () => ({ learnFromChat: true }),
    conversationLines: () => [],
    call: () => async (input) => {
      prompt = input.prompt;
      data.memory.notes.push(NOTES[1]);
      return JSON.stringify({ add: [disabled.text.toUpperCase(), NOTES[1].text, "Use pnpm"] });
    },
  });
  await learning.after(Promise.resolve(), { text: "New message" });
  await saved.promise;
  assert.ok(!prompt.includes(disabled.text));
  assert.deepEqual(
    data.memory.notes.map(({ text, enabled }) => [text, enabled]),
    [
      [disabled.text, false],
      [NOTES[1].text, true],
      ["Use pnpm", true],
    ],
  );
});

test("duplicate checks respect Project scope before and after the model answers", async () => {
  const existing = { ...NOTES[0], project: "/a" };
  const projects = [
    { path: "/a", name: "A" },
    { path: "/b", name: "B" },
  ];
  const add = ["/a", "/b", null].map((project) => ({ project, text: existing.text.toUpperCase() }));
  const call = async () => JSON.stringify({ add });
  const changes = await learnFrom({ call, message: "Use this in both projects", notes: [existing], projects });
  assert.deepEqual(
    changes.add.map((item) => item.project),
    ["/b", null],
  );
  const current = [
    { ...existing, enabled: false },
    { ...NOTES[0], enabled: false },
  ];
  const result = applyLearned(current, { add, update: [], forget: [] });
  assert.deepEqual(
    result.map(({ project, enabled }) => [project, enabled]),
    [
      ["/a", false],
      [undefined, false],
      ["/b", true],
    ],
  );
});
