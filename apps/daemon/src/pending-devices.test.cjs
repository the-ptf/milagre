const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createPendingDevices } = require("./pending-devices.cjs");

function queue(t, { redialMs } = {}) {
  const shown = [];
  const pending = createPendingDevices({ now: () => 0, until: () => 60_000, onPending: (requests) => void shown.push(requests), redialMs });
  const live = [];
  t.after(() => pending.dropAll());
  const ask = (key, kind, code = null) => {
    const abort = new AbortController();
    const request = { waited: false, abort };
    request.verdict = pending.awaitAllow({ key, kind, code, signal: abort.signal, waiting: () => (request.waited = true) });
    live.push(request);
    return request;
  };
  return { pending, ask, shown };
}

test("reopening pairing keeps the kind of a request still waiting", async (t) => {
  const { pending, ask } = queue(t);
  const asPhone = ask("keyA", "phone");
  pending.reopen();
  const swapped = ask("keyA", "computer");
  assert.equal(swapped.waited, false);
  assert.equal(await swapped.verdict, "busy");
  pending.allow("keyA");
  assert.equal(await asPhone.verdict, "allowed");
});

test("reopening pairing forgets a request that ended", async (t) => {
  const { pending, ask } = queue(t);
  const asComputer = ask("keyA", "computer");
  asComputer.abort.abort();
  assert.equal(await asComputer.verdict, "dropped");
  pending.reopen();
  const asPhone = ask("keyA", "phone");
  assert.equal(asPhone.waited, true);
  pending.deny("keyA");
  assert.equal(await asPhone.verdict, "denied");
});

test("an allowed key keeps its kind while it saves, so a redial can't ask as the other kind", async (t) => {
  const { pending, ask } = queue(t);
  const asPhone = ask("keyA", "phone");
  pending.allow("keyA");
  assert.equal(await asPhone.verdict, "allowed");
  const swapped = ask("keyA", "computer");
  assert.equal(swapped.waited, false);
  assert.equal(await swapped.verdict, "busy");
});

test("a code stays with the key that showed it, so Allow by code can't reach another key", async (t) => {
  const { pending, ask } = queue(t, { redialMs: 0 });
  const phone = ask("keyA", "phone", "123456");
  phone.abort.abort();
  assert.equal(await phone.verdict, "dropped");
  const other = ask("keyB", "computer", "123456");
  assert.equal(other.waited, false);
  assert.equal(await other.verdict, "busy");
  assert.throws(() => pending.allow("123456"), /no longer waiting/);
});

test("phones that came and went don't use up the history a new computer needs", async (t) => {
  const { pending, ask } = queue(t, { redialMs: 0 });
  for (let i = 0; i < 256; i++) {
    const request = ask(`phone${i}`, "phone");
    request.abort.abort();
    await request.verdict;
  }
  assert.equal(await ask("phone256", "phone").verdict, "busy");
  const desk = ask("deskA", "computer");
  assert.equal(desk.waited, true);
  pending.allow("deskA");
  assert.equal(await desk.verdict, "allowed");
});

test("a phone that keeps hanging up and redialing stays one request on screen, and Allow reaches it", async (t) => {
  const { pending, ask, shown } = queue(t);
  let phone;
  for (let i = 0; i < 8; i++) {
    phone = ask("keyA", "phone", "123456");
    assert.equal(phone.waited, true);
    phone.abort.abort();
  }
  phone = ask("keyA", "phone", "123456");
  assert.deepEqual(
    shown.map((requests) => requests.map(({ key, code }) => [key, code])),
    [[["keyA", "123456"]]],
  );
  pending.allow("123456");
  assert.equal(await phone.verdict, "allowed");
  assert.deepEqual(pending.list(), []);
});

test("Allow reaches a phone that hung up and has not redialed yet", async (t) => {
  const { pending, ask } = queue(t);
  const phone = ask("keyA", "phone", "123456");
  phone.abort.abort();
  pending.allow("123456");
  assert.equal(await phone.verdict, "allowed");
});

test("a phone that hung up and never redials leaves the screen", async (t) => {
  const { pending, ask, shown } = queue(t, { redialMs: 5 });
  const phone = ask("keyA", "phone", "123456");
  phone.abort.abort();
  assert.equal(pending.list().length, 1);
  assert.equal(await phone.verdict, "dropped");
  assert.deepEqual(shown.at(-1), []);
  assert.throws(() => pending.allow("123456"), /no longer waiting/);
});

test("a redial takes over the wait, so the socket it replaced can't end it", async (t) => {
  const { pending, ask } = queue(t, { redialMs: 0 });
  const first = ask("keyA", "phone", "123456");
  const second = ask("keyA", "phone", "123456");
  assert.equal(await first.verdict, "dropped");
  first.abort.abort();
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(pending.list().length, 1);
  pending.allow("123456");
  assert.equal(await second.verdict, "allowed");
});
