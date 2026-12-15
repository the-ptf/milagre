const assert = require("node:assert/strict");
const test = require("node:test");
const { createScout } = require("./scout.cjs");

const PROJECTS = [
  { path: "/p/rdfood", name: "rdfood" },
  { path: "/p/happiergym", name: "happiergym" },
  { path: "/p/quiet", name: "quiet" },
];
const CI = {
  kind: "ci",
  branch: "main",
  since: "2026-12-14T07:12:00Z",
  url: "https://github.com/me/x/commit/1",
  checks: [{ name: "test", url: null, summary: "", log: "FAIL a.test.ts" }],
};
const ISSUE = { kind: "issue", number: 9, title: "Crash on launch", url: "https://github.com/me/x/issues/9" };

const idea = (title) => ({ title, text: `${title}.`, brief: `Do ${title}`, detail: null });

function scoutSetup({ settings = { enabled: true, ideasScout: true }, found = {}, proposals = {}, fail = [], proposed = {}, dropAll = false } = {}) {
  const calls = { collected: [], investigated: [], batches: [] };
  const scout = createScout({
    settings: () => settings,
    projects: async () => PROJECTS,
    signals: {
      collect: async (path) => {
        calls.collected.push(path);
        return found[path] ?? [];
      },
    },
    investigate: async ({ projectPath, prompt, tools }) => {
      calls.investigated.push({ projectPath, prompt });
      if (fail.includes(projectPath)) throw new Error("the session broke");
      const [tool] = tools;
      assert.equal(tool.name, "orchestrator_propose_idea");
      assert.equal(tool.readOnly, true);
      for (const proposal of proposals[projectPath] ?? []) calls.answers = [...(calls.answers ?? []), await tool.run(proposal)];
    },
    ideas: {
      titles: (projectPath) => proposed[projectPath] ?? [],
      proposeBatch: (entries, { intro }) => {
        calls.batches.push({ entries, intro: intro(entries) });
        return dropAll ? { posted: 0, held: 0, dropped: entries.length } : { posted: entries.length, held: 0, dropped: 0 };
      },
    },
  });
  return { scout, calls };
}

test("a Project with signals gets one read-only investigation, and the ideas go out as one batch with an intro", async () => {
  const { scout, calls } = scoutSetup({
    found: { "/p/rdfood": [CI], "/p/happiergym": [ISSUE] },
    proposals: { "/p/rdfood": [idea("Fix the failing test")], "/p/happiergym": [idea("Guard the launch crash")] },
  });
  const result = await scout.run("Brief from the Routine");
  assert.deepEqual(result, { status: "acted", summary: "2 ideas" });
  assert.deepEqual(
    calls.investigated.map((call) => call.projectPath),
    ["/p/happiergym", "/p/rdfood"],
  );
  const call = calls.investigated.find((entry) => entry.projectPath === "/p/rdfood");
  assert.match(call.prompt, /^Angelo's morning scout\. You can only read/);
  assert.match(call.prompt, /Brief from the Routine/);
  assert.match(call.prompt, /CI is failing on main since 2026-12-14T07:12:00Z/);
  assert.match(call.prompt, /```\nFAIL a\.test\.ts\n```/);
  assert.match(calls.investigated[0].prompt, /at most 3 ideas with orchestrator_propose_idea/);
  assert.match(call.prompt, /at most 2 ideas with/);
  assert.equal(calls.batches.length, 1);
  assert.equal(calls.batches[0].intro, "Morning scout: 2 ideas from happiergym and rdfood.");
  assert.deepEqual(
    calls.batches[0].entries.map((entry) => [entry.source, entry.projectPath, entry.fromTaskId, entry.after]),
    [
      ["scout", "/p/happiergym", null, null],
      ["scout", "/p/rdfood", null, null],
    ],
  );
});

test("one idea reads in the singular", async () => {
  const { scout, calls } = scoutSetup({ found: { "/p/rdfood": [CI] }, proposals: { "/p/rdfood": [idea("Fix the failing test")] } });
  assert.equal((await scout.run("")).summary, "1 idea");
  assert.equal(calls.batches[0].intro, "Morning scout: 1 idea from rdfood.");
});

test("an investigation knows what Angelo already proposed in its Project", async () => {
  const { scout, calls } = scoutSetup({ found: { "/p/rdfood": [CI], "/p/happiergym": [ISSUE] }, proposed: { "/p/rdfood": ["Pin the Node version"] } });
  await scout.run("Brief");
  const promptOf = (path) => calls.investigated.find((call) => call.projectPath === path).prompt;
  assert.match(promptOf("/p/rdfood"), /even in other words:\n- Pin the Node version/);
  assert.doesNotMatch(promptOf("/p/happiergym"), /already proposed/);
});

test("three ideas are the most a Run proposes, across Projects, and repeated titles are refused", async () => {
  const { scout, calls } = scoutSetup({
    found: { "/p/happiergym": [ISSUE], "/p/rdfood": [CI] },
    proposals: { "/p/happiergym": [idea("One"), idea("one"), idea("Two"), idea("Three"), idea("Four")], "/p/rdfood": [idea("Five")] },
  });
  await scout.run("");
  assert.deepEqual(
    calls.batches[0].entries.map((entry) => entry.title),
    ["One", "Two", "Three"],
  );
  assert.deepEqual(
    calls.answers.map((answer) => answer.split(".")[0]),
    [
      "Angelo will ask the owner",
      "You already proposed this idea",
      "Angelo will ask the owner",
      "Angelo will ask the owner",
      "Angelo already has all the ideas it takes this morning",
    ],
  );
  assert.deepEqual(
    calls.investigated.map((call) => call.projectPath),
    ["/p/happiergym"],
    "the full Run doesn't start another investigation",
  );
});

test("the rest of the ideas count shrinks as Projects are investigated", async () => {
  const { scout, calls } = scoutSetup({
    found: { "/p/happiergym": [ISSUE], "/p/rdfood": [CI] },
    proposals: { "/p/happiergym": [idea("One"), idea("Two")] },
  });
  await scout.run("");
  assert.match(calls.investigated[1].prompt, /at most 1 idea with/);
});

test("nothing found, or nothing proposed, is a quiet Run that posts nothing", async () => {
  const none = scoutSetup();
  assert.deepEqual(await none.scout.run(""), { status: "quiet", summary: "Nothing worth doing today" });
  assert.equal(none.calls.investigated.length, 0, "Projects without signals are not investigated");
  assert.equal(none.calls.collected.length, PROJECTS.length);

  const nothingToAdd = scoutSetup({ found: { "/p/rdfood": [CI] } });
  assert.equal((await nothingToAdd.scout.run("")).status, "quiet");
  assert.equal(nothingToAdd.calls.investigated.length, 1);
  assert.equal(nothingToAdd.calls.batches.length, 0);
});

test("when Angelo or the scout is off, a Run reads nothing", async () => {
  for (const settings of [
    { enabled: false, ideasScout: true },
    { enabled: true, ideasScout: false },
  ]) {
    const { scout, calls } = scoutSetup({ settings, found: { "/p/rdfood": [CI] } });
    assert.equal((await scout.run("")).status, "quiet");
    assert.deepEqual(calls.collected, []);
    assert.deepEqual(calls.investigated, []);
  }
});

test("an investigation that fails doesn't stop the others", async () => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    const { scout, calls } = scoutSetup({
      found: { "/p/happiergym": [ISSUE], "/p/rdfood": [CI] },
      proposals: { "/p/rdfood": [idea("Fix the failing test")] },
      fail: ["/p/happiergym"],
    });
    assert.deepEqual(await scout.run(""), { status: "acted", summary: "1 idea" });
    assert.equal(calls.investigated.length, 2);

    const broken = scoutSetup({ found: { "/p/happiergym": [ISSUE], "/p/rdfood": [CI] }, fail: ["/p/happiergym"] });
    await assert.rejects(broken.scout.run(""), /^Error: Couldn't look into happiergym: the session broke$/, "it never reports a failed look as nothing to do");

    const dropped = scoutSetup({
      found: { "/p/happiergym": [ISSUE], "/p/rdfood": [CI] },
      proposals: { "/p/rdfood": [idea("Fix the failing test")] },
      fail: ["/p/happiergym"],
      dropAll: true,
    });
    await assert.rejects(dropped.scout.run(""), /Couldn't look into happiergym/, "ideas that all dropped out don't hide a failed look");
  } finally {
    console.warn = warn;
  }
});

test("a Run looks at five Projects at most", async () => {
  const many = Array.from({ length: 8 }, (_, index) => ({ path: `/p/p${index}`, name: `p${index}` }));
  const collected = [];
  const scout = createScout({
    settings: () => ({ enabled: true, ideasScout: true }),
    projects: async () => many,
    signals: { collect: async (path) => (collected.push(path), []) },
    investigate: async () => {},
    ideas: { titles: () => [], proposeBatch: () => ({ posted: 0, held: 0, dropped: 0 }) },
  });
  await scout.run("");
  assert.deepEqual(collected, ["/p/p0", "/p/p1", "/p/p2", "/p/p3", "/p/p4"]);
});
