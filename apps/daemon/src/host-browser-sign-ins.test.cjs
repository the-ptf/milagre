const test = require("node:test");
const assert = require("node:assert/strict");
const { createDesktopCommands } = require("./desktop-commands.cjs");
const { createHostBrowserSignIns } = require("./host-browser-sign-ins.cjs");

function setup(t, { methods = ["browser-panel:clear-sign-ins", "editor:list"], computers = [{ id: "studio", name: "Studio", online: true }] } = {}) {
  const port = createDesktopCommands();
  t.after(() => port.close());
  const sent = [];
  port.register("desktop", methods, (request) => {
    sent.push([request.method, request.args]);
    queueMicrotask(() => port.respond("desktop", { id: request.id, result: { cleared: true } }));
  });
  return { signIns: createHostBrowserSignIns({ desktop: port, computers: () => computers }), sent };
}

test("the phone sees this Mac's sign-ins and each paired computer's", async (t) => {
  const { signIns } = setup(t);
  assert.deepEqual(await signIns.invoke("browser:sign-ins", []), {
    sessions: [
      { id: "local", name: null },
      { id: "studio", name: "Studio" },
    ],
    imported: [],
  });
});

test("the profiles imported from another browser come along, by source and sites only", async (t) => {
  const port = createDesktopCommands();
  t.after(() => port.close());
  port.register("desktop", ["browser-panel:imported-sites"], (request) =>
    queueMicrotask(() =>
      port.respond("desktop", {
        id: request.id,
        result: [
          { from: "Safari · Safari", at: 2, sites: ["github.com"], value: "never-this" },
          { from: "Firefox · work", at: 1, sites: ["linear.app"] },
        ],
      }),
    ),
  );
  const signIns = createHostBrowserSignIns({ desktop: port, computers: () => [] });
  assert.deepEqual(
    (await signIns.invoke("browser:sign-ins", [])).imported,
    [
      { from: "Safari · Safari", at: 2, sites: ["github.com"], site: "github.com" },
      { from: "Firefox · work", at: 1, sites: ["linear.app"], site: "linear.app" },
    ],
    "an older phone keys and titles each row by `site`, so two profiles never share one",
  );
});

test("a sign-out reaches the desktop app's clear for that session only", async (t) => {
  const { signIns, sent } = setup(t);
  assert.deepEqual(await signIns.invoke("browser:sign-ins:clear", ["studio"]), { cleared: true });
  assert.deepEqual(await signIns.invoke("browser:sign-ins:clear", ["local"]), { cleared: true });
  await assert.rejects(signIns.invoke("browser:sign-ins:clear", ["santo"]), /no Browser sign-ins for that computer/);
  await assert.rejects(signIns.invoke("browser:sign-ins:clear", ["editor:list"]), /no Browser sign-ins/);
  assert.deepEqual(sent, [
    ["browser-panel:clear-sign-ins", ["studio"]],
    ["browser-panel:clear-sign-ins", ["local"]],
  ]);
});

test("with no desktop app open, a sign-out says so", async (t) => {
  const { signIns } = setup(t, { methods: ["editor:list"] });
  await assert.rejects(signIns.invoke("browser:sign-ins:clear", ["local"]), (error) => error.code === "CAPABILITY_UNAVAILABLE");
});
