const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { normalizeOrchestratorSettings } = require("@milagre/shared/orchestrator");
const { setup, until, settled } = require("./service-test-helpers.cjs");

const ROUTE = { project: "/p/happiergym", role: "build", title: "Improve the thinking row", reason: "Milagre Chat", confidence: 0.9 };
const CAPTURE = "Library/Application Support/scrawl/captures/scrawl-1796948260529-16556-6.scrawl";

function home(t, files = []) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "milagre-home-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), "");
  }
  return dir;
}

function saveSettings(store, patch) {
  store.update((current) => ({ ...current, settings: normalizeOrchestratorSettings({ ...current.settings, ...patch }) }));
}

/** This computer ("victor") and paired computers, each with its own home folder; the others are busier unless told otherwise. */
function fleet(t, { files = [], computers = {} } = {}) {
  const invoked = [];
  const others = Object.fromEntries(
    Object.entries(computers).map(([name, { files: held = [], cpu = 0.95, old = false }]) => {
      const dir = home(t, held);
      const there = setup(t, {
        extraPorts: {
          home: () => dir,
          projects: async () => [{ path: `/Users/${name}/happiergym`, name: "happiergym" }],
          capacity: async () => ({ cpu, memoryFree: 0.1, agents: 6 }),
        },
      });
      return [name, { ...there, old }];
    }),
  );
  const remote = {
    enabled: () => true,
    thisMac: () => "victor",
    list: () => Object.keys(others).map((name) => ({ id: name, name, online: true })),
    invoke: async (id, method, args) => {
      invoked.push([id, method, args]);
      const there = others[id];
      if (method === "orchestrator:capacity") return there.orchestrator.capacity();
      if (method === "orchestrator:files:held") {
        if (there.old) throw new Error("Missing command contract: orchestrator:files:held");
        return there.orchestrator.heldFiles(args[0]);
      }
      if (method === "orchestrator:read") return there.orchestrator.snapshot();
      if (method === "orchestrator:start-here") return there.orchestrator.startHere(args[0]);
      throw new Error(`Unexpected method ${method}`);
    },
  };
  const dir = home(t, files);
  const here = setup(t, { remote, reply: ROUTE, extraPorts: { home: () => dir } });
  return { here, others, invoked };
}

test("a task naming a capture folder only the Studio has runs on the Studio, even when the Studio is busier", async (t) => {
  const { here, others, invoked } = fleet(t, { computers: { Studio: { files: [`${CAPTURE}/contact-sheet.png`, `${CAPTURE}/frames/0001.png`] } } });
  const task = await here.orchestrator.send(`Before changing anything, open contact-sheet.png and inspect frames/ in ~/${CAPTURE}. Use the marks.`);
  await until(() => others.Studio.calls.sent.length === 1);
  const saved = here.store.task(task.id);
  assert.equal(saved.computer, "Studio");
  assert.equal(here.calls.sent.length, 0, "nothing started on the computer without the capture");
  assert.equal(saved.reason.computer, "Studio has the file the task names");
  assert.match(others.Studio.calls.sent[0].prompt, /scrawl-1796948260529-16556-6\.scrawl/);
  const [, , [probe]] = invoked.find(([, method]) => method === "orchestrator:files:held");
  assert.deepEqual(probe.paths, [`~/${CAPTURE}`, "~/Library/Application"], "only the path travels, not the rest of the sentence");
});

test("a prompt naming several files goes to the computer holding all of them, not the one holding some", async (t) => {
  const { here, others } = fleet(t, {
    files: ["shots/before.png"],
    computers: { Studio: { files: ["shots/before.png", "shots/after.png", "notes/review.md"] } },
  });
  const task = await here.orchestrator.send("Compare ~/shots/before.png with ~/shots/after.png and apply ~/notes/review.md");
  await until(() => others.Studio.calls.sent.length === 1);
  assert.equal(here.store.task(task.id).reason.computer, "Studio has the 3 files the task names");
  for (const file of ["~/shots/before.png", "~/shots/after.png", "~/notes/review.md"]) assert.ok(others.Studio.calls.sent[0].prompt.includes(file));
});

test("when this computer holds every file the task names it runs here, without asking roomier computers", async (t) => {
  const { here, invoked } = fleet(t, { files: ["shots/before.png", "shots/after.png"], computers: { Studio: { cpu: 0.05 } } });
  const task = await here.orchestrator.send("Compare ~/shots/before.png with ~/shots/after.png");
  await settled(here.orchestrator, task.id);
  const saved = here.store.task(task.id);
  assert.equal(saved.state, "started");
  assert.equal(saved.reason.computer, "This computer has the 2 files the task names");
  assert.deepEqual(invoked, []);
});

test("with Use other computers off, files elsewhere don't move the task, and its reason says the file isn't here", async (t) => {
  const { here, invoked } = fleet(t, { computers: { Studio: { files: ["Downloads/brief.pdf"] } } });
  saveSettings(here.store, { useOtherComputers: false });
  const task = await here.orchestrator.send("Follow ~/Downloads/brief.pdf for the new onboarding copy");
  await settled(here.orchestrator, task.id);
  assert.equal(here.store.task(task.id).computer ?? null, null);
  assert.equal(here.store.task(task.id).reason.computer, "A file the task names isn't on this computer, and Use other computers is off");
  assert.deepEqual(invoked, [], "no paired computer is asked anything");
});

test("with Use other computers off, naming a computer never sends the task to one that wasn't named", async (t) => {
  const named = fleet(t, { computers: { Studio: {}, Mini: { files: ["shots/a.png"] } } });
  saveSettings(named.here.store, { useOtherComputers: false });
  const remote = await named.here.orchestrator.send("Crop ~/shots/a.png on @computer:Studio");
  await until(() => named.others.Studio.calls.sent.length === 1);
  assert.equal(named.others.Mini.calls.sent.length, 0);
  assert.deepEqual(new Set(named.invoked.map(([id]) => id)), new Set(["Studio"]), "Mini is never asked");
  assert.equal(named.here.store.task(remote.id).reason.computer, "You asked for it");

  const here = fleet(t, { computers: { Studio: { files: ["shots/a.png"] } } });
  saveSettings(here.here.store, { useOtherComputers: false });
  const local = await here.here.orchestrator.send("Crop ~/shots/a.png on @computer:victor");
  await settled(here.here.orchestrator, local.id);
  assert.equal(here.others.Studio.calls.sent.length, 0);
  assert.equal(here.here.store.task(local.id).reason.computer, "You asked for this computer");
});

test("a named computer without the files loses to the one that has them, whether that's this computer or a third", async (t) => {
  const local = fleet(t, { files: ["captures/a.scrawl/contact-sheet.png"], computers: { Studio: { cpu: 0.05 } } });
  const kept = await local.here.orchestrator.send("Look at ~/captures/a.scrawl/contact-sheet.png on @computer:Studio");
  await settled(local.here.orchestrator, kept.id);
  assert.equal(local.others.Studio.calls.sent.length, 0);
  assert.equal(local.here.store.task(kept.id).reason.computer, "Studio doesn't have the files the task names, so it runs here");

  const third = fleet(t, { computers: { Studio: { cpu: 0.05 }, Mini: { files: ["shots/a.png"] } } });
  const moved = await third.here.orchestrator.send("Crop ~/shots/a.png on @computer:Studio");
  await until(() => third.others.Mini.calls.sent.length === 1);
  assert.equal(third.here.store.task(moved.id).reason.computer, "Studio doesn't have the files the task names, so it runs on Mini");
});

test("naming this computer doesn't keep a task here when only another computer has its files", async (t) => {
  const { here, others } = fleet(t, { computers: { Studio: { files: ["shots/a.png"] } } });
  const task = await here.orchestrator.send("Crop ~/shots/a.png on @computer:victor");
  await until(() => others.Studio.calls.sent.length === 1);
  assert.equal(here.store.task(task.id).reason.computer, "This computer doesn't have the files the task names, so it runs on Studio");
});

test("a computer set to Never doesn't win the file count; the best computer that takes tasks on its own does", async (t) => {
  const { here, others } = fleet(t, {
    computers: { Studio: { files: ["shots/a.png"] }, Vault: { files: ["shots/a.png", "shots/b.png"], cpu: 0.05 } },
  });
  saveSettings(here.store, { computerPreferences: { Vault: "never" } });
  const task = await here.orchestrator.send("Compare ~/shots/a.png with ~/shots/b.png");
  await until(() => others.Studio.calls.sent.length === 1);
  assert.equal(others.Vault.calls.sent.length, 0);
  assert.equal(here.store.task(task.id).reason.computer, "Studio has 1 of the 2 files the task names");
});

test("a computer too old to say which files it holds counts as holding none, so placement falls back to room", async (t) => {
  const { here, others } = fleet(t, { computers: { Studio: { files: ["shots/a.png"], cpu: 0.05, old: true } } });
  const task = await here.orchestrator.send("Crop ~/shots/a.png");
  await until(() => others.Studio.calls.sent.length === 1);
  assert.match(here.store.task(task.id).reason.computer, /^Studio has the most room/);
});
