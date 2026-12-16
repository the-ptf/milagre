const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createOrchestratorStore } = require("./store.cjs");
const { createScoutRoutine, SCOUT_NAME } = require("./scout-routine.cjs");
const { SCOUT_PROMPT } = require("./scout.cjs");
const { normalizeOrchestratorSettings } = require("@milagre/shared/orchestrator");

function setup(t, settings = { enabled: true, ideasScout: true }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "milagre-scout-routine-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createOrchestratorStore({ file: path.join(dir, "orchestrator.json") });
  const change = (patch) => store.update((current) => ({ ...current, settings: normalizeOrchestratorSettings({ ...current.settings, ...patch }) }));
  change(settings);
  const listed = [];
  const created = [];
  const routines = {
    list: () => ({ routines: [...listed] }),
    create: async (input) => {
      created.push(input);
      const routine = { id: `r${created.length}`, ...input };
      listed.push(routine);
      return routine;
    },
    remove: async (id) => {
      listed.splice(
        listed.findIndex((routine) => routine.id === id),
        1,
      );
      return { removed: true };
    },
  };
  const scout = createScoutRoutine({ store, routines, timezone: () => "America/Sao_Paulo" });
  return { store, change, listed, created, scout };
}

const scoutId = (store) => store.read().ideas.scoutRoutineId;

test("turning the scout on makes one Routine, every day at nine, and reconciling again keeps one", async (t) => {
  const { store, listed, created, scout } = setup(t);
  await scout.reconcile();
  await Promise.all([scout.reconcile(), scout.reconcile()]);
  assert.equal(listed.length, 1);
  assert.deepEqual(created[0], {
    name: SCOUT_NAME,
    prompt: SCOUT_PROMPT,
    trigger: { kind: "schedule", cron: "0 9 * * *", timezone: "America/Sao_Paulo" },
    target: { kind: "orchestrator" },
  });
  assert.equal(scoutId(store), "r1");
  assert.equal(scout.isScout("r1"), true);
  assert.equal(scout.isScout("r2"), false);
});

test("two reconciles started together still make one Routine", async (t) => {
  const { listed, scout } = setup(t);
  await Promise.all([scout.reconcile(), scout.reconcile(), scout.reconcile()]);
  assert.equal(listed.length, 1);
});

test("turning the scout or Angelo off removes the Routine and forgets it", async (t) => {
  for (const patch of [{ ideasScout: false }, { enabled: false }]) {
    const { store, change, listed, scout } = setup(t);
    await scout.reconcile();
    change(patch);
    await scout.reconcile();
    assert.equal(listed.length, 0);
    assert.equal(scoutId(store), null);
    assert.equal(store.read().settings.ideasScout, patch.enabled === false, "Angelo off keeps the owner's choice");
  }
});

test("a Routine the owner deleted turns the scout off instead of coming back", async (t) => {
  const { store, listed, created, scout } = setup(t);
  await scout.reconcile();
  listed.length = 0;
  await scout.reconcile();
  assert.equal(created.length, 1);
  assert.equal(store.read().settings.ideasScout, false);
  assert.equal(scoutId(store), null);
});

test("a paused Routine stays and leaves the setting on", async (t) => {
  const { store, listed, scout } = setup(t);
  await scout.reconcile();
  listed[0].enabled = false;
  await scout.reconcile();
  assert.equal(listed.length, 1);
  assert.equal(store.read().settings.ideasScout, true);
});

test("a Daily scout Routine that exists already is adopted, not duplicated", async (t) => {
  const { store, listed, created, scout } = setup(t);
  listed.push({ id: "mine", name: SCOUT_NAME, target: { kind: "orchestrator" }, trigger: { kind: "schedule" } });
  await scout.reconcile();
  assert.equal(created.length, 0);
  assert.equal(scoutId(store), "mine");
});

test("a failure to create the Routine is left for the next reconcile", async (t) => {
  const { store, scout } = setup(t);
  const warn = console.warn;
  console.warn = () => {};
  try {
    const failing = createScoutRoutine({
      store,
      routines: { list: () => ({ routines: [] }), create: async () => Promise.reject(new Error("read only")), remove: async () => {} },
    });
    assert.equal(await failing.reconcile(), false);
  } finally {
    console.warn = warn;
  }
  assert.equal(scoutId(store), null);
  assert.equal(store.read().settings.ideasScout, true);
  assert.equal(await scout.reconcile(), true);
  assert.equal(scoutId(store), "r1");
});
