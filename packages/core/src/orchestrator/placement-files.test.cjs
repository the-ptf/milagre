const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { normalizeOrchestratorSettings } = require("@milagre/shared/orchestrator");
const { setup, until, settled } = require("./service-test-helpers.cjs");
const { resolvePath } = require("./referenced-files.cjs");

const ROUTE = { project: "/p/happiergym", role: "build", title: "Improve the thinking row", reason: "Milagre Chat", confidence: 0.9 };

function home(t, files = []) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "milagre-home-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), "");
  }
  return dir;
}

function useOtherComputers(store, on) {
  store.update((current) => ({ ...current, settings: normalizeOrchestratorSettings({ ...current.settings, useOtherComputers: on }) }));
}

/** This Mac and a paired Studio, each with its own home folder, the Studio busier than this Mac. */
function pair(t, { macFiles = [], studioFiles = [], studioCpu = 0.95, oldStudio = false } = {}) {
  const studioHome = home(t, studioFiles);
  const studio = setup(t, {
    extraPorts: {
      home: () => studioHome,
      projects: async () => [{ path: "/Users/s/happiergym", name: "happiergym" }],
      capacity: async () => ({ cpu: studioCpu, memoryFree: 0.1, agents: 6 }),
    },
  });
  const invoked = [];
  const remote = {
    enabled: () => true,
    thisMac: () => "victor",
    list: () => [{ id: "studio-id", name: "Studio", online: true }],
    invoke: async (_id, method, args) => {
      invoked.push(method);
      if (method === "orchestrator:capacity") return studio.orchestrator.capacity();
      if (method === "orchestrator:files:held") {
        if (oldStudio) throw new Error("Missing command contract: orchestrator:files:held");
        return studio.orchestrator.heldFiles(args[0]);
      }
      if (method === "orchestrator:read") return studio.orchestrator.snapshot();
      if (method === "orchestrator:start-here") return studio.orchestrator.startHere(args[0]);
      throw new Error(`Unexpected method ${method}`);
    },
  };
  const macHome = home(t, macFiles);
  const mac = setup(t, { remote, reply: ROUTE, extraPorts: { home: () => macHome } });
  return { mac, studio, studioHome, macHome, invoked };
}

test("a task naming a capture folder only the Studio has runs on the Studio, even when the Studio is busier, and its agent can open each file", async (t) => {
  const capture = "Library/Application Support/scrawl/captures/scrawl-1796948260529-16556-6.scrawl";
  const { mac, studio, studioHome } = pair(t, { studioFiles: [`${capture}/contact-sheet.png`, `${capture}/frames/0001.png`] });
  const prompt = `Before changing anything, open contact-sheet.png and inspect frames/ in ~/${capture}. Use the marks, words, and visual context.`;
  const task = await mac.orchestrator.send(prompt);
  await until(() => studio.calls.sent.length === 1);
  const saved = mac.store.task(task.id);
  assert.equal(saved.computer, "Studio");
  assert.equal(mac.calls.sent.length, 0, "nothing started on the computer without the capture");
  assert.equal(saved.reason.computer, "Studio has the file the task names");
  const [sent] = studio.calls.sent;
  assert.match(sent.prompt, /scrawl-1796948260529-16556-6\.scrawl/);
  const folder = resolvePath(`~/${capture}. Use the marks`, { home: studioHome });
  assert.ok(fs.existsSync(path.join(folder, "contact-sheet.png")) && fs.existsSync(path.join(folder, "frames", "0001.png")));
});

test("files only another computer holds send the task there even with Use other computers off", async (t) => {
  const { mac, studio } = pair(t, { studioFiles: ["Downloads/brief.pdf"] });
  useOtherComputers(mac.store, false);
  const task = await mac.orchestrator.send("Follow ~/Downloads/brief.pdf for the new onboarding copy");
  await until(() => studio.calls.sent.length === 1);
  assert.equal(mac.store.task(task.id).computer, "Studio");
});

test("a prompt naming several files goes to the computer holding all of them, not the one holding some", async (t) => {
  const { mac, studio } = pair(t, { macFiles: ["shots/before.png"], studioFiles: ["shots/before.png", "shots/after.png", "notes/review.md"] });
  const task = await mac.orchestrator.send("Compare ~/shots/before.png with ~/shots/after.png and apply ~/notes/review.md");
  await until(() => studio.calls.sent.length === 1);
  assert.equal(mac.store.task(task.id).reason.computer, "Studio has the 3 files the task names");
  const [sent] = studio.calls.sent;
  for (const file of ["~/shots/before.png", "~/shots/after.png", "~/notes/review.md"]) assert.ok(sent.prompt.includes(file));
});

test("when this computer holds every file the task names it runs here, without asking roomier computers", async (t) => {
  const { mac, invoked } = pair(t, { macFiles: ["shots/before.png", "shots/after.png"], studioCpu: 0.05 });
  const task = await mac.orchestrator.send("Compare ~/shots/before.png with ~/shots/after.png");
  await settled(mac.orchestrator, task.id);
  const saved = mac.store.task(task.id);
  assert.equal(saved.state, "started");
  assert.equal(saved.computer ?? null, null);
  assert.equal(saved.reason.computer, "This computer has the 2 files the task names");
  assert.deepEqual(invoked, []);
  assert.match(mac.calls.sent[0].prompt, /~\/shots\/after\.png/);
});

test("a named computer without the files the task names loses to the computer that has them, and says why", async (t) => {
  const { mac, studio } = pair(t, { macFiles: ["captures/a.scrawl/contact-sheet.png"], studioCpu: 0.05 });
  const task = await mac.orchestrator.send("Look at ~/captures/a.scrawl/contact-sheet.png on @computer:Studio");
  await settled(mac.orchestrator, task.id);
  assert.equal(studio.calls.sent.length, 0);
  assert.equal(mac.calls.sent.length, 1);
  assert.equal(mac.store.task(task.id).reason.computer, "Studio doesn't have the files the task names, so it runs here");
});

test("a computer too old to say which files it holds counts as holding none, so placement falls back to room", async (t) => {
  const { mac, studio } = pair(t, { studioFiles: ["shots/a.png"], studioCpu: 0.05, oldStudio: true });
  const task = await mac.orchestrator.send("Crop ~/shots/a.png");
  await until(() => studio.calls.sent.length === 1);
  assert.match(mac.store.task(task.id).reason.computer, /^Studio has the most room/);
});
