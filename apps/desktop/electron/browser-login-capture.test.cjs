const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createLoginCapture, handleLoginCapture } = require("./browser-login-capture.cjs");
const { FILL } = require("@milagre/core/browser-login-fill");

const MAIN = { top: true };

function fixture(t, { exists = false } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "milagre-save-login-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const sent = [];
  const saved = [];
  const checks = [];
  const capture = createLoginCapture({
    host: () => ({ send: (channel, payload) => sent.push([channel, payload]) }),
    isPanelPage: (contents) => contents.panel === true,
    vault: {
      check: async (login) => (checks.push(login), { exists }),
      save: async (login) => (saved.push(login), { name: "LOGIN_GITHUB_COM_ABC123", replaced: false }),
    },
    dataDir,
  });
  const page = (url = "https://github.com/session", id = 7) => ({ id, panel: true, mainFrame: MAIN, getURL: () => url });
  const login = { origin: "https://github.com", username: "octo-dev", password: "typed-by-me-123456" };
  return { capture, sent, saved, checks, page, login, dataDir };
}

test("a sign-in the person submits on a panel page becomes an offer with the site and username, never the password", async (t) => {
  const { capture, sent, saved, page, login } = fixture(t);
  const offer = await capture.candidate(page(), login, MAIN);
  assert.deepEqual(sent, [["browser-panel:save-login", { from: 7, token: offer.token, origin: "https://github.com", username: "octo-dev", update: false }]]);
  assert.equal(JSON.stringify(sent).includes(login.password), false);
  assert.deepEqual(await capture.save(offer.token, {}), { name: "LOGIN_GITHUB_COM_ABC123", replaced: false });
  assert.deepEqual(saved, [login]);
  await assert.rejects(capture.save(offer.token), /no longer waiting/, "a token saves once");
});

test("nothing is offered on a page an agent typed into or scripted, until it loads again", async (t) => {
  const { capture, sent, page, login } = fixture(t);
  capture.command(7, "DOM.getDocument");
  assert.notEqual(await capture.candidate(page(), login, MAIN), null, "reading the page isn't writing to it");
  for (const method of ["Input.insertText", "Input.dispatchKeyEvent", "Runtime.evaluate", "Runtime.callFunctionOn", "DOM.setAttributeValue"]) {
    const fresh = fixture(t);
    fresh.capture.command(7, method);
    assert.equal(await fresh.capture.candidate(fresh.page(), fresh.login, MAIN), null, method);
    fresh.capture.loaded(7);
    assert.notEqual(await fresh.capture.candidate(fresh.page(), fresh.login, MAIN), null, `${method}, then a new document`);
  }
  assert.equal(sent.length, 1);
});

test("an offer needs a panel page on the same site, a real password, and a login the vault doesn't already hold", async (t) => {
  const { capture, page, login, checks } = fixture(t);
  assert.equal(await capture.candidate({ ...page(), panel: false }, login, MAIN), null, "not a Browser panel page");
  assert.equal(await capture.candidate(page("https://evil.example/login"), login, MAIN), null, "the page isn't on the login's site");
  assert.equal(await capture.candidate(page(), { ...login, password: "" }, MAIN), null);
  assert.equal(await capture.candidate(page(), { ...login, password: "x".repeat(1001) }, MAIN), null);
  assert.equal(await capture.candidate(page("http://example.com/"), { ...login, origin: "http://example.com" }, MAIN), null, "no plain http site");
  assert.equal(checks.length, 0, "the vault isn't asked about a refused candidate");
  assert.equal(await capture.candidate(page(), login, { top: false }), null, "a sign-in from a frame inside the page");
  assert.equal(await capture.candidate(page(), login, null), null, "a sign-in that doesn't say which frame sent it");
  const known = fixture(t, { exists: true });
  assert.equal((await known.capture.candidate(known.page(), known.login, MAIN)).update, true, "a site and username the vault already has");
  assert.deepEqual(known.checks, [{ origin: "https://github.com", username: "octo-dev" }], "the vault is never asked about a password");
});

test("Never for this site is remembered across restarts, and Not now forgets the password", async (t) => {
  const { capture, page, login, dataDir } = fixture(t);
  const offer = await capture.candidate(page(), login, MAIN);
  assert.deepEqual(await capture.never(offer.token), { never: true });
  assert.equal(await capture.candidate(page(), login, MAIN), null);
  const restarted = createLoginCapture({
    host: () => null,
    isPanelPage: () => true,
    vault: { check: async () => ({ state: "new" }), save: async () => ({}) },
    dataDir,
  });
  assert.equal(await restarted.candidate(page(), login, MAIN), null);
  const other = fixture(t);
  const second = await other.capture.candidate(other.page(), other.login, MAIN);
  assert.deepEqual(other.capture.dismiss(second.token), { dismissed: true });
  await assert.rejects(other.capture.save(second.token), /no longer waiting/);
});

test("only the Milagre window itself saves, dismisses or never offers", async () => {
  const handlers = new Map();
  const listened = [];
  const window = { id: 1 };
  const capture = { save: async () => ({ saved: true }), dismiss: () => ({ dismissed: true }), never: async () => ({ never: true }) };
  handleLoginCapture(
    { handle: (name, handler) => handlers.set(name, handler), on: (name) => listened.push(name) },
    /** @type {any} */ (capture),
    () => /** @type {any} */ (window),
  );
  assert.deepEqual([...handlers.keys()], ["browser-panel:save-login", "browser-panel:dismiss-login", "browser-panel:never-save-login"]);
  assert.deepEqual(listened, ["browser-panel:password-typed", "browser-panel:login-candidate"]);
  assert.deepEqual(await handlers.get("browser-panel:save-login")({ sender: window }, "token"), { saved: true });
  assert.throws(() => handlers.get("browser-panel:save-login")({ sender: { id: 9 } }, "token"), /Only the Milagre window/);
});

test("a page that moves on, or that an agent touches, while the offer is prepared offers nothing", async (t) => {
  let release;
  let asked;
  const nextAsk = () => new Promise((resolve) => (asked = resolve));
  let waiting = nextAsk();
  const { capture, page, login, sent } = fixture(t);
  const slow = createLoginCapture({
    host: () => ({ send: (channel, payload) => sent.push([channel, payload]) }),
    isPanelPage: () => true,
    vault: {
      check: () =>
        new Promise((resolve) => {
          release = resolve;
          asked();
        }),
      save: async () => ({}),
    },
    dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "milagre-save-login-slow-")),
  });
  const pending = slow.candidate(page(), login, MAIN);
  await waiting;
  waiting = nextAsk();
  slow.loaded(7);
  release({ exists: false });
  assert.equal(await pending, null, "a new document came while the vault answered");
  const second = slow.candidate(page(), { ...login, password: "another-123456" }, MAIN);
  await waiting;
  slow.command(7, "Input.dispatchKeyEvent");
  release({ exists: false });
  assert.equal(await second, null, "an agent typed while the vault answered");
  assert.equal(capture.command(7, "Page.addScriptToEvaluateOnNewDocument"), null);
  capture.loaded(7);
  assert.equal(await capture.candidate(page(), login, MAIN), null, "a script queued for every later document keeps the page marked");
});

test("while a password the person typed is on a page, agents can't run code there, read its fields or see what it sends", () => {
  const { capture, page } = fixture({ after: () => {} });
  assert.equal(capture.command(7, "Runtime.evaluate"), null);
  capture.loaded(7);
  capture.typed(/** @type {any} */ (page()));
  for (const method of [
    "Runtime.evaluate",
    "Runtime.callFunctionOn",
    "Runtime.getProperties",
    "Runtime.addBinding",
    "Page.addScriptToEvaluateOnNewDocument",
    "Page.setDocumentContent",
    "Debugger.setBreakpointByUrl",
    "DOMDebugger.setEventListenerBreakpoint",
    "HeapProfiler.takeHeapSnapshot",
    "DOM.getDocument",
    "DOM.getOuterHTML",
    "DOM.querySelector",
    "DOM.performSearch",
    "CSS.addRule",
  ])
    assert.match(String(capture.command(7, method, {})), /A password you typed, or one Milagre filled, is on this page/, method);
  assert.match(String(capture.command(7, "Page.navigate", { url: "javascript:alert(1)" })), /password you typed/);
  for (const method of ["Input.dispatchMouseEvent", "Accessibility.getFullAXTree", "DOM.getBoxModel", "Page.captureScreenshot", "Runtime.enable"])
    assert.equal(capture.command(7, method, {}), null, method);
  assert.equal(capture.command(7, "Page.navigate", { url: "https://github.com/" }), null);
  assert.equal(capture.command(7, "Runtime.callFunctionOn", { functionDeclaration: FILL }), null, "a saved login's fill still runs");

  assert.equal(capture.event(7, "DOM.setChildNodes", { nodes: [] }), null, "the DOM can hold the password in a value attribute");
  const sent = capture.event(7, "Network.requestWillBeSent", {
    requestId: "42",
    request: { url: "https://github.com/session", method: "POST", postData: "password=typed-by-me-123456", hasPostData: true },
  });
  assert.equal(JSON.stringify(sent).includes("typed-by-me"), false);
  assert.equal(capture.event(7, "Fetch.requestPaused", { requestId: "f1", networkId: "43", request: { postData: "password=x" } }).request.postData, undefined);
  capture.loaded(7);
  assert.equal(capture.command(7, "Runtime.evaluate"), null, "a new document");
  assert.match(
    String(capture.command(7, "Network.getRequestPostData", { requestId: "42" })),
    /isn't shown/,
    "the sign-in's body stays hidden after the page moves on",
  );
  assert.equal(capture.command(7, "Network.getRequestPostData", { requestId: "99" }), null);
  assert.deepEqual(capture.event(7, "DOM.setChildNodes", { nodes: [] }), { nodes: [] });
  assert.equal(capture.event(7, "DOM.attributeModified", { nodeId: 3, name: "value", value: "hunter2" }), null, "a value attribute change never goes out");
  assert.match(String(capture.command(7, "DOMSnapshot.captureSnapshot", {})), /DOM snapshots/, "a snapshot carries what fields hold, so it's never taken");
});

test("a saved login's fill counts as a password on the page, and typing where an agent ran code warns the person", (t) => {
  const { capture, page, sent } = fixture(t);
  capture.command(7, "Runtime.callFunctionOn", { functionDeclaration: FILL });
  assert.match(String(capture.command(7, "Runtime.evaluate", {})), /password you typed/);
  capture.typed(/** @type {any} */ (page()));
  assert.deepEqual(sent, [], "Milagre's own fill isn't an agent's code");

  capture.loaded(7);
  capture.command(7, "Input.insertText", {});
  capture.typed(/** @type {any} */ (page()));
  assert.deepEqual(sent, [], "typing and clicks leave no code behind");

  capture.loaded(7);
  capture.command(7, "Runtime.evaluate", {});
  capture.typed(/** @type {any} */ (page()));
  capture.loaded(7);
  capture.command(7, "Page.addScriptToEvaluateOnNewDocument", {});
  capture.loaded(7);
  capture.typed(/** @type {any} */ (page()));
  assert.deepEqual(sent, [
    ["browser-panel:password-warning", { from: 7, standing: false }],
    ["browser-panel:password-warning", { from: 7, standing: true }],
  ]);
});

test("a password dismissed or saved isn't offered again", async (t) => {
  const { capture, page, login } = fixture(t);
  const offer = await capture.candidate(page(), login, MAIN);
  capture.dismiss(offer.token);
  assert.equal(await capture.candidate(page(), login, MAIN), null);
  assert.notEqual(await capture.candidate(page(), { ...login, password: "different-123456" }, MAIN), null);
});

test("no agent command reaches Save login or reading another browser: only the list of imported sites is a desktop command", () => {
  const { native, commands } = JSON.parse(fs.readFileSync(path.join(__dirname, "../../../packages/core/src/command-contracts.json"), "utf8"));
  const windowOnly = [
    "save-login",
    "dismiss-login",
    "never-save-login",
    "import-sources",
    "import-sites",
    "import-sessions",
    "forget-imported",
    "open-full-disk-access",
  ].map((name) => `browser-panel:${name}`);
  assert.deepEqual(
    windowOnly.filter((name) => native.includes(name) || name in commands),
    [],
  );
  assert.ok(native.includes("browser-panel:imported-sites"));
});
