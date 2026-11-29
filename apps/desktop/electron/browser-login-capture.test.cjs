const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createLoginCapture, handleLoginCapture } = require("./browser-login-capture.cjs");

function fixture(t, { state = "new" } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "milagre-save-login-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const sent = [];
  const saved = [];
  const checks = [];
  const capture = createLoginCapture({
    host: () => ({ send: (channel, payload) => sent.push([channel, payload]) }),
    isPanelPage: (contents) => contents.panel === true,
    vault: {
      check: async (login) => (checks.push(login), { state }),
      save: async (login) => (saved.push(login), { name: "LOGIN_GITHUB_COM_ABC123", replaced: false }),
    },
    dataDir,
  });
  const page = (url = "https://github.com/session", id = 7) => ({ id, panel: true, getURL: () => url });
  const login = { origin: "https://github.com", username: "octo-dev", password: "typed-by-me-123456" };
  return { capture, sent, saved, checks, page, login, dataDir };
}

test("a sign-in the person submits on a panel page becomes an offer with the site and username, never the password", async (t) => {
  const { capture, sent, saved, page, login } = fixture(t);
  const offer = await capture.candidate(page(), login);
  assert.deepEqual(sent, [["browser-panel:save-login", { from: 7, token: offer.token, origin: "https://github.com", username: "octo-dev", update: false }]]);
  assert.equal(JSON.stringify(sent).includes(login.password), false);
  assert.deepEqual(await capture.save(offer.token, {}), { name: "LOGIN_GITHUB_COM_ABC123", replaced: false });
  assert.deepEqual(saved, [login]);
  await assert.rejects(capture.save(offer.token), /no longer waiting/, "a token saves once");
});

test("nothing is offered on a page an agent typed into or scripted, until it loads again", async (t) => {
  const { capture, sent, page, login } = fixture(t);
  capture.command(7, "DOM.getDocument");
  assert.notEqual(await capture.candidate(page(), login), null, "reading the page isn't writing to it");
  for (const method of ["Input.insertText", "Input.dispatchKeyEvent", "Runtime.evaluate", "Runtime.callFunctionOn", "DOM.setAttributeValue"]) {
    const fresh = fixture(t);
    fresh.capture.command(7, method);
    assert.equal(await fresh.capture.candidate(fresh.page(), fresh.login), null, method);
    fresh.capture.loaded(7);
    assert.notEqual(await fresh.capture.candidate(fresh.page(), fresh.login), null, `${method}, then a new document`);
  }
  assert.equal(sent.length, 1);
});

test("an offer needs a panel page on the same site, a real password, and a login the vault doesn't already hold", async (t) => {
  const { capture, page, login, checks } = fixture(t);
  assert.equal(await capture.candidate({ ...page(), panel: false }, login), null, "not a Browser panel page");
  assert.equal(await capture.candidate(page("https://evil.example/login"), login), null, "the page isn't on the login's site");
  assert.equal(await capture.candidate(page(), { ...login, password: "" }), null);
  assert.equal(await capture.candidate(page(), { ...login, password: "x".repeat(1001) }), null);
  assert.equal(await capture.candidate(page("http://example.com/"), { ...login, origin: "http://example.com" }), null, "no plain http site");
  assert.equal(checks.length, 0, "the vault isn't asked about a refused candidate");
  const same = fixture(t, { state: "same" });
  assert.equal(await same.capture.candidate(same.page(), same.login), null, "the vault already holds this exact login");
  const changed = fixture(t, { state: "changed" });
  assert.equal((await changed.capture.candidate(changed.page(), changed.login)).update, true, "a new password for a saved login");
});

test("Never for this site is remembered across restarts, and Not now forgets the password", async (t) => {
  const { capture, page, login, dataDir } = fixture(t);
  const offer = await capture.candidate(page(), login);
  assert.deepEqual(await capture.never(offer.token), { never: true });
  assert.equal(await capture.candidate(page(), login), null);
  const restarted = createLoginCapture({
    host: () => null,
    isPanelPage: () => true,
    vault: { check: async () => ({ state: "new" }), save: async () => ({}) },
    dataDir,
  });
  assert.equal(await restarted.candidate(page(), login), null);
  const other = fixture(t);
  const second = await other.capture.candidate(other.page(), other.login);
  assert.deepEqual(other.capture.dismiss(second.token), { dismissed: true });
  await assert.rejects(other.capture.save(second.token), /no longer waiting/);
});

test("only the window's own channel saves, dismisses or never offers", () => {
  const handled = [];
  const listened = [];
  handleLoginCapture({ handle: (name) => handled.push(name), on: (name) => listened.push(name) }, /** @type {any} */ ({}));
  assert.deepEqual(handled, ["browser-panel:save-login", "browser-panel:dismiss-login", "browser-panel:never-save-login"]);
  assert.deepEqual(listened, ["browser-panel:login-candidate"]);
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
