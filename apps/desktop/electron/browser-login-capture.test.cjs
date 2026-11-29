const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createLoginCapture, handleLoginCapture, askFrames } = require("./browser-login-capture.cjs");
const { FILL } = require("@milagre/core/browser-login-fill");

const MAIN = { top: true };
const PASSWORD_FILL = { functionDeclaration: FILL, arguments: [{ value: "https://github.com" }, { value: "password" }, { value: "x" }] };

function fixture(t, { exists = false, ask, now } = {}) {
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
    ask,
    now,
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
  assert.deepEqual(listened, ["browser-panel:password-typed", "browser-panel:password-shown", "browser-panel:login-candidate"]);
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
  capture.typed(/** @type {any} */ (page()), "top", { trusted: true });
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
  for (const method of ["Input.dispatchMouseEvent", "DOM.getBoxModel", "Runtime.enable"]) assert.equal(capture.command(7, method, {}), null, method);
  assert.equal(capture.command(7, "Page.navigate", { url: "https://github.com/" }), null);
  assert.equal(capture.command(7, "Runtime.callFunctionOn", PASSWORD_FILL), null, "a saved login's fill still runs");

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
  capture.command(7, "Runtime.callFunctionOn", PASSWORD_FILL);
  assert.match(String(capture.command(7, "Runtime.evaluate", {})), /password you typed/);
  capture.typed(/** @type {any} */ (page()), "top", { trusted: true });
  assert.deepEqual(sent, [], "Milagre's own fill isn't an agent's code");

  capture.loaded(7);
  capture.command(7, "Input.insertText", {});
  capture.typed(/** @type {any} */ (page()), "top", { trusted: true });
  assert.deepEqual(sent, [], "typing and clicks leave no code behind");

  capture.loaded(7);
  capture.command(7, "Runtime.evaluate", {});
  capture.typed(/** @type {any} */ (page()), "top", { trusted: true });
  capture.loaded(7);
  capture.command(7, "Page.addScriptToEvaluateOnNewDocument", {});
  capture.loaded(7);
  capture.typed(/** @type {any} */ (page()), "top", { trusted: true });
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

test("Fetch can't swap a response or redirect a request while a password is on the page, and outside it that counts as code", (t) => {
  const { capture, page, sent } = fixture(t);
  capture.command(7, "Fetch.enable", {});
  capture.command(7, "Fetch.continueRequest", { requestId: "a" });
  capture.typed(/** @type {any} */ (page()), "top", { trusted: true });
  assert.deepEqual(sent, [], "intercepting and letting requests through leaves no code");
  for (const [method, params] of [
    ["Fetch.fulfillRequest", { requestId: "b", responseCode: 200 }],
    ["Fetch.continueRequest", { requestId: "c", url: "https://evil.example/app.js" }],
    ["Fetch.getResponseBody", { requestId: "d" }],
    ["Network.continueInterceptedRequest", { interceptionId: "e" }],
    ["Page.captureSnapshot", {}],
  ])
    assert.match(String(capture.command(7, method, params)), /password you typed/, method);
  assert.equal(capture.command(7, "Fetch.continueRequest", { requestId: "f" }), null, "a paused request still goes on");
  capture.loaded(7);
  capture.command(7, "Fetch.fulfillRequest", { requestId: "g" });
  capture.typed(/** @type {any} */ (page()), "top", { trusted: true });
  assert.deepEqual(sent, [["browser-panel:password-warning", { from: 7, standing: false }]], "a swapped response can be a script");
});

test("screenshots and the accessibility tree stop while the typed password shows as text, and wait for the frames to say it doesn't", async (t) => {
  const asked = [];
  let answer = false;
  const { capture, page } = fixture(t, { ask: async (contentsId, frames) => (asked.push([contentsId, [...frames]]), answer) });
  assert.equal(capture.command(7, "Page.captureScreenshot", {}), null, "no password on the page");
  capture.typed(/** @type {any} */ (page()), "frame-2", { trusted: true });
  assert.equal(await capture.command(7, "Page.captureScreenshot", {}), null, "it shows as dots");
  assert.deepEqual(asked, [[7, ["frame-2"]]]);
  answer = true;
  assert.match(String(await capture.command(7, "Accessibility.getFullAXTree", {})), /shows as text/, "a Show password click the frame hadn't reported yet");
  capture.shown(/** @type {any} */ (page()), "frame-2", true);
  assert.match(String(await capture.command(7, "Page.captureScreenshot", {})), /shows as text/);
  const frame = await capture.event(7, "Page.screencastFrame", { data: "real-pixels", sessionId: 3 });
  assert.notEqual(frame.data, "real-pixels");
  assert.equal(frame.sessionId, 3, "the viewer still acknowledges the frame");
  capture.shown(/** @type {any} */ (page()), "frame-2", false);
  answer = false;
  assert.equal((await capture.event(7, "Page.screencastFrame", { data: "real-pixels" })).data, "real-pixels", "dots, and the frame reported just now");
  capture.loaded(7);
  assert.equal(capture.command(7, "Page.captureScreenshot", {}), null);
});

test("a fill's own input tells which frame to ask, but only the person's typing warns or starts the guard", (t) => {
  const { capture, page, sent } = fixture(t);
  capture.command(7, "Runtime.evaluate", {});
  capture.typed(/** @type {any} */ (page()), "top", { trusted: false });
  assert.deepEqual(sent, []);
  assert.equal(capture.command(7, "Runtime.evaluate", {}), null);
});

test("request bodies hidden during a sign-in stay hidden, however many requests follow", (t) => {
  const { capture, page } = fixture(t);
  capture.typed(/** @type {any} */ (page()), "top", { trusted: true });
  capture.event(7, "Network.requestWillBeSent", { requestId: "login", request: { postData: "pw=secret-value" } });
  for (let index = 0; index < 6000; index++) capture.event(7, "Network.requestWillBeSent", { requestId: `r${index}`, request: {} });
  capture.loaded(7);
  assert.match(String(capture.command(7, "Network.getRequestPostData", { requestId: "login" })), /isn't shown/);
});

test("asking a page's frames: only those that had a password, any one showing it wins, and silence counts as shown", async () => {
  const frame = (processId, routingId) => ({
    processId,
    routingId,
    sent: [],
    send(channel, nonce) {
      this.sent.push([channel, nonce]);
    },
  });
  const top = frame(1, 1);
  const inner = frame(1, 2);
  const other = frame(2, 3);
  const guest = /** @type {any} */ ({ id: 7, isDestroyed: () => false, mainFrame: { framesInSubtree: [top, inner, other] } });
  const answers = new Map();
  const pending = askFrames(guest, new Set(["1:1", "1:2"]), answers, 1000);
  assert.deepEqual([top.sent.length, inner.sent.length, other.sent.length], [1, 1, 0]);
  const reply = answers.get(top.sent[0][1]);
  reply(7, "1:1", false);
  reply(7, "2:3", true);
  reply(7, "1:2", false);
  assert.equal(await pending, false);
  const second = askFrames(guest, new Set(["1:2"]), answers, 1000);
  answers.get(inner.sent[1][1])(7, "1:2", true);
  assert.equal(await second, true);
  assert.equal(await askFrames(guest, new Set(["1:2"]), new Map(), 10), true, "no answer in time");
  assert.equal(await askFrames(guest, new Set(), answers, 10), false, "no frame had a password");
});

test("the guard reads addresses and request changes the way Chromium does", (t) => {
  const { capture, page } = fixture(t);
  capture.typed(/** @type {any} */ (page()), "top", { trusted: true });
  for (const url of ["java\nscript:alert(1)", " javascript:alert(1)", "JAVASCRIPT:alert(1)", "java\tscript:void 0"])
    assert.match(String(capture.command(7, "Page.navigate", { url })), /password you typed/, JSON.stringify(url));
  assert.match(String(capture.command(7, "Fetch.continueRequest", { requestId: "a", headers: [{ name: "Accept", value: "*/*" }] })), /password you typed/);
  assert.equal(capture.command(7, "Fetch.continueRequest", { requestId: "b", interceptResponse: false }), null);
  assert.match(String(capture.command(7, "Network.getRequestPostData", { requestId: "never-seen" })), /isn't shown/, "no body while a password is on the page");
});

test("a request sent just before the first keystroke reached Milagre is hidden like one sent after it", (t) => {
  const { capture, page } = fixture(t);
  capture.event(7, "Network.requestWillBeSent", { requestId: "crossed", request: {} });
  capture.typed(/** @type {any} */ (page()), "top", { trusted: true });
  capture.loaded(7);
  assert.match(String(capture.command(7, "Network.getRequestPostData", { requestId: "crossed" })), /isn't shown/);
});

test("while the password shows, accessibility updates stop, and a screenshot that finished as it appeared is dropped", async (t) => {
  let answer = false;
  const { capture, page } = fixture(t, { ask: async () => answer });
  capture.typed(/** @type {any} */ (page()), "top", { trusted: true });
  capture.shown(/** @type {any} */ (page()), "top", false);
  assert.equal(capture.after(7, "Runtime.enable"), null);
  assert.equal(await capture.after(7, "Page.captureScreenshot"), null);
  answer = true;
  assert.match(String(await capture.after(7, "Page.captureScreenshot")), /shows as text/);
  capture.shown(/** @type {any} */ (page()), "top", false);
  answer = false;
  assert.deepEqual(await capture.event(7, "Accessibility.nodesUpdated", { nodes: [] }), { nodes: [] });
  capture.shown(/** @type {any} */ (page()), "top", true);
  assert.equal(await capture.event(7, "Accessibility.nodesUpdated", { nodes: [] }), null);
});

test("a page of a Chat on another computer is guarded too, but never offers Save login", async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "milagre-save-login-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const capture = createLoginCapture({
    host: () => /** @type {any} */ ({ send: () => {} }),
    isPanelPage: () => false,
    isGuest: () => true,
    vault: { check: async () => ({ exists: false }), save: async () => ({ name: "", replaced: false }) },
    dataDir,
  });
  const remote = /** @type {any} */ ({ id: 9, mainFrame: MAIN, getURL: () => "https://github.com/session" });
  capture.typed(remote, "top", { trusted: true });
  assert.match(String(capture.command(9, "Runtime.evaluate", {})), /password you typed/);
  assert.equal(await capture.candidate(remote, { origin: "https://github.com", username: "octo", password: "remote-pass-1234" }, MAIN), null);
});

test("a screenshot is dropped if the password showed at any point while it was taken, or the page moved on", async (t) => {
  const { capture, page } = fixture(t, { ask: async () => false });
  capture.typed(/** @type {any} */ (page()), "top", { trusted: true });
  capture.shown(/** @type {any} */ (page()), "top", false);
  let started = capture.begin(7);
  capture.shown(/** @type {any} */ (page()), "top", true);
  capture.shown(/** @type {any} */ (page()), "top", false);
  assert.match(String(await capture.after(7, "Page.captureScreenshot", {}, started)), /shows as text/, "shown and hidden again during the capture");
  started = capture.begin(7);
  capture.loaded(7);
  assert.match(String(await capture.after(7, "Page.captureScreenshot", {}, started)), /shows as text/, "the document that had the password is gone");
  started = capture.begin(7);
  assert.equal(await capture.after(7, "Page.captureScreenshot", {}, started), null, "a new document no password was typed in");
});

test("a password on the page that no frame reports, or whose frames went quiet, counts as showing", async (t) => {
  let clock = 1000;
  const { capture, page } = fixture(t, { ask: async () => false, now: () => clock });
  capture.command(7, "Runtime.callFunctionOn", PASSWORD_FILL);
  assert.match(String(await capture.command(7, "Page.captureScreenshot", {})), /shows as text/, "a fill no frame reported");
  capture.typed(/** @type {any} */ (page()), "top", { trusted: false });
  capture.shown(/** @type {any} */ (page()), "top", false);
  assert.equal(await capture.command(7, "Page.captureScreenshot", {}), null);
  assert.equal((await capture.event(7, "Page.screencastFrame", { data: "pixels" })).data, "pixels");
  clock += 2000;
  assert.notEqual((await capture.event(7, "Page.screencastFrame", { data: "pixels" })).data, "pixels", "no report for two seconds");
});

test("request bodies: a fill hides the second before it too, a crowded second closes them all, and a body read under way is checked again", (t) => {
  const fill = fixture(t);
  fill.capture.event(7, "Network.requestWillBeSent", { requestId: "before-fill", request: {} });
  fill.capture.command(7, "Runtime.callFunctionOn", PASSWORD_FILL);
  fill.capture.loaded(7);
  assert.match(String(fill.capture.command(7, "Network.getRequestPostData", { requestId: "before-fill" })), /isn't shown/);

  const crowded = fixture(t);
  for (let index = 0; index < 250; index++) crowded.capture.event(7, "Network.requestWillBeSent", { requestId: `r${index}`, request: {} });
  crowded.capture.typed(/** @type {any} */ (crowded.page()), "top", { trusted: true });
  crowded.capture.loaded(7);
  assert.match(String(crowded.capture.command(7, "Network.getRequestPostData", { requestId: "unrelated" })), /isn't shown/);

  const racing = fixture(t);
  assert.equal(racing.capture.command(7, "Network.getRequestPostData", { requestId: "login" }), null);
  racing.capture.typed(/** @type {any} */ (racing.page()), "top", { trusted: true });
  assert.match(String(racing.capture.after(7, "Network.getRequestPostData", { requestId: "login" })), /isn't shown/);
});

test("changing a request's headers before a password is typed counts as an agent's code", (t) => {
  const { capture, page, sent } = fixture(t);
  capture.command(7, "Fetch.continueRequest", { requestId: "a", headers: [{ name: "Accept", value: "text/javascript" }] });
  capture.typed(/** @type {any} */ (page()), "top", { trusted: true });
  assert.deepEqual(sent, [["browser-panel:password-warning", { from: 7, standing: false }]]);
});

test("filling the saved username leaves the page open for filling the password; only the password fill starts the guard", (t) => {
  const { capture } = fixture(t);
  capture.command(7, "Runtime.callFunctionOn", {
    functionDeclaration: FILL,
    arguments: [{ value: "https://github.com" }, { value: "username" }, { value: "octo" }],
  });
  assert.equal(capture.command(7, "Runtime.evaluate", {}), null);
  capture.command(7, "Runtime.callFunctionOn", PASSWORD_FILL);
  assert.equal(capture.command(7, "DOM.resolveNode", { backendNodeId: 4 }), null, "a later fill finds its field");
  assert.equal(capture.command(7, "Runtime.callFunctionOn", PASSWORD_FILL), null);
  assert.match(String(capture.command(7, "Runtime.evaluate", {})), /password you typed/);
});

test("one frame's reports don't vouch for another that went quiet", async (t) => {
  let clock = 0;
  const { capture, page } = fixture(t, { now: () => clock, ask: async () => false });
  capture.typed(/** @type {any} */ (page()), "top", { trusted: true });
  capture.typed(/** @type {any} */ (page()), "frame-2", { trusted: true });
  capture.shown(/** @type {any} */ (page()), "top", false);
  capture.shown(/** @type {any} */ (page()), "frame-2", false);
  answer = false;
  assert.equal((await capture.event(7, "Page.screencastFrame", { data: "pixels" })).data, "pixels");
  clock = 1000;
  capture.shown(/** @type {any} */ (page()), "top", false);
  clock = 2000;
  assert.notEqual((await capture.event(7, "Page.screencastFrame", { data: "pixels" })).data, "pixels");
});

test("a recording running when a password comes onto the page sends nothing more and keeps its stream closed", (t) => {
  const { capture, page } = fixture(t);
  assert.equal(capture.command(7, "Tracing.start", {}), null);
  capture.event(7, "Tracing.dataCollected", { value: [1] });
  capture.typed(/** @type {any} */ (page()), "top", { trusted: true });
  assert.equal(capture.event(7, "Tracing.dataCollected", { value: [2] }), null);
  assert.match(String(capture.command(7, "Tracing.start", {})), /password you typed/, "no new recording");
  capture.event(7, "Tracing.tracingComplete", { stream: "s1" });
  capture.loaded(7);
  assert.match(String(capture.command(7, "IO.read", { handle: "s1" })), /recording ran while a password/);
  assert.equal(capture.command(7, "IO.read", { handle: "other" }), null);
});

test("a live frame or accessibility update is checked against the frames before it goes out", async (t) => {
  let answer = false;
  const { capture, page } = fixture(t, { ask: async () => answer });
  capture.typed(/** @type {any} */ (page()), "top", { trusted: true });
  capture.shown(/** @type {any} */ (page()), "top", false);
  assert.equal((await capture.event(7, "Page.screencastFrame", { data: "pixels" })).data, "pixels");
  answer = true;
  assert.notEqual((await capture.event(7, "Page.screencastFrame", { data: "pixels" })).data, "pixels", "Show clicked, its report not in yet");
  assert.equal(await capture.event(7, "Accessibility.nodesUpdated", { nodes: [] }), null);
});

test("a save the vault refuses leaves the offer waiting, and one save runs at a time", async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "milagre-save-login-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const attempts = [];
  let next = () => Promise.reject(new Error("The vault is locked."));
  const capture = createLoginCapture({
    host: () => /** @type {any} */ ({ send: () => {} }),
    isPanelPage: () => true,
    vault: { check: async () => ({ exists: false }), save: (login) => (attempts.push(login), next()) },
    dataDir,
  });
  const page = /** @type {any} */ ({ id: 7, mainFrame: MAIN, getURL: () => "https://github.com/session" });
  const login = { origin: "https://github.com", username: "octo-dev", password: "typed-by-me-123456" };
  const offer = await capture.candidate(page, login, MAIN);
  await assert.rejects(capture.save(offer.token), /vault is locked/);
  let finish = () => {};
  next = () => new Promise((resolve) => (finish = () => resolve({ name: "LOGIN_GITHUB_COM_ABC123", replaced: false })));
  const saving = capture.save(offer.token);
  await assert.rejects(capture.save(offer.token), /already being saved/);
  finish();
  assert.deepEqual(await saving, { name: "LOGIN_GITHUB_COM_ABC123", replaced: false });
  assert.equal(attempts.length, 2);
  await assert.rejects(capture.save(offer.token), /no longer waiting/);
});
