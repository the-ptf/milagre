import test from "node:test";
import assert from "node:assert/strict";
import type { HostUpdate } from "./app-update.ts";
import { ComputerUpdates, offers, SNOOZE_MS, updateAction, type UpdateTarget } from "./computer-updates.ts";
import type { ProviderUpdate } from "./provider-update-view.ts";

const claude: ProviderUpdate = { provider: "claude", installedVersion: "2.1.3", version: "2.1.4" };
const antigravity: ProviderUpdate = { provider: "antigravity", installedVersion: "1.2.3", version: "1.3.0" };
const ready: HostUpdate = { current: "1.0.0", version: "1.0.1", status: "downloaded", progress: 100 };
function computer(id: string, providers: ProviderUpdate[], app: HostUpdate = null): UpdateTarget {
  return {
    id,
    name: id,
    local: id === "local",
    providers: async () => providers,
    app: async () => app,
    check: async () => app,
    restart: async () => assert.fail("Unexpected restart"),
    install: async () => assert.fail("Unexpected CLI install"),
  };
}
function setup(t: test.TestContext) {
  let now = 100;
  let saved: string | null = null;
  const create = () => {
    const store = new ComputerUpdates(
      {
        load: async () => saved,
        save: async (value) => {
          saved = value;
        },
      },
      () => now,
    );
    t.after(store.stop);
    return store;
  };
  const store = create();
  const rows = () => store.snapshot().flatMap((g) => g.rows);
  return {
    store,
    create,
    rows,
    advance: (ms: number) => {
      now += ms;
      store.setTargets(store.snapshot().map((g) => g.target));
    },
  };
}
test("only actionable releases for the three requested tools create offers", () => {
  assert.deepEqual(offers("a", null, [{ ...claude, provider: "codex" }]), []);
  assert.deepEqual(offers("a", { ...ready, status: "up-to-date" }, []), []);
  assert.deepEqual(offers("a", { ...ready, current: "1.0.1" }, []), []);
  assert.deepEqual(
    offers("a", ready, [antigravity, claude]).map((o) => o.tool),
    ["milagre", "claude", "antigravity"],
  );
});
test("dismissals survive reload, isolate computer and tool, expire after 48 hours and stay out of Update All", async (t) => {
  const { store, create, rows, advance } = setup(t);
  const local = computer("local", [claude, antigravity]);
  const remote = computer("studio", [claude], ready);
  const calls: string[] = [];
  local.install = async (provider) => {
    calls.push(provider);
    return { ok: true };
  };
  const targets = [local, remote];
  store.setTargets(targets);
  await Promise.all([store.load(), store.refreshAll()]);
  const stale = rows();
  store.snooze("local", "claude");
  store.snooze("studio");
  assert.deepEqual(
    rows().map((r) => r.tool),
    ["antigravity"],
  );
  await store.update(stale);
  assert.deepEqual(calls, ["antigravity"]);
  const reopened = create();
  reopened.setTargets(targets);
  await Promise.all([reopened.load(), reopened.refreshAll()]);
  assert.deepEqual(
    reopened.snapshot().flatMap((g) => g.rows.map((r) => r.tool)),
    ["antigravity"],
  );
  advance(SNOOZE_MS - 1);
  reopened.setTargets(targets);
  assert.equal(reopened.snapshot().length, 1);
  advance(1);
  reopened.setTargets(targets);
  assert.equal(reopened.snapshot().length, 2);
  assert.equal(reopened.snapshot()[0]?.rows.length, 2);
});
test("Update All queues each computer separately, preserves versions and restarts this computer last", async (t) => {
  const { store, rows, advance } = setup(t);
  const calls: string[] = [];
  const local = computer("local", [claude, antigravity], ready);
  const remote = computer("studio", [antigravity], ready);
  const gate = Promise.withResolvers<void>();
  for (const target of [local, remote]) {
    target.install = async (p) => {
      calls.push(target.id + " " + p);
      await gate.promise;
      return { ok: true };
    };
    target.restart = async () => calls.push(target.id + " restart");
  }
  store.setTargets([local, remote]);
  await Promise.all([store.load(), store.refreshAll()]);
  const first = store.update(rows());
  await store.update(rows());
  assert.deepEqual(calls, ["local claude", "studio antigravity"]);
  assert.equal(updateAction(rows()).busy, true);
  assert.deepEqual(
    rows().map((r) => r.status),
    ["queued", "updating", "queued", "queued", "updating"],
  );
  assert.deepEqual(
    rows().map((r) => r.from),
    ["1.0.0", "2.1.3", "1.2.3", "1.0.0", "1.2.3"],
  );
  gate.resolve();
  await first;
  assert.deepEqual(calls, ["local claude", "studio antigravity", "local antigravity", "studio restart", "local restart"]);
  assert.equal(rows().filter((r) => r.status === "done").length, 3);
  advance(1201);
  assert.deepEqual(
    rows().map((r) => r.tool),
    ["milagre", "milagre"],
  );
  for (const target of [local, remote]) {
    target.app = async () => ({ ...ready, status: "up-to-date", current: "1.0.1", version: null });
    target.providers = async () => [];
  }
  await store.refreshAll();
  assert.ok(rows().every((r) => r.status === "done"));
  advance(1201);
  assert.deepEqual(store.snapshot(), []);
});
test("a failure stays beside the provider and retries only the selected version", async (t) => {
  const { store, rows } = setup(t);
  const host = computer("studio", [claude, antigravity]);
  let attempts = 0;
  host.install = async (provider, version) => {
    assert.equal(provider, "claude");
    assert.equal(version, claude.version);
    if (!attempts++) throw new Error("Download interrupted");
    return { ok: true };
  };
  store.setTargets([host]);
  await Promise.all([store.load(), store.refreshAll()]);
  await store.update(rows().slice(0, 1));
  assert.equal(rows()[0]?.error, "Download interrupted");
  assert.equal(rows()[0]?.status, "failed");
  await store.update(rows().slice(0, 1));
  assert.deepEqual(
    rows().map((r) => r.status),
    ["done", "available"],
  );
});
test("new connections ignore an earlier response at the same address and keep independent progress", async (t) => {
  const { store, rows } = setup(t);
  const old = computer("studio", []);
  const gate = Promise.withResolvers<ProviderUpdate[]>();
  old.providers = () => gate.promise;
  const current = computer("studio", [{ ...antigravity, progress: { phase: "download", received: 12, total: 100 } }], {
    ...ready,
    status: "downloading",
    progress: 71,
  });
  current.connection = {};
  store.setTargets([old]);
  const before = store.refreshAll();
  store.setTargets([current]);
  await Promise.all([store.load(), store.refreshAll()]);
  gate.resolve([claude]);
  await before;
  assert.deepEqual(
    rows().map((r) => r.percent),
    [71, 12],
  );
  store.setTargets([]);
  assert.deepEqual(store.snapshot(), []);
});

test("a modern host receives the whole CLI queue before the first install finishes", async (t) => {
  const { store, rows } = setup(t);
  const host = computer(
    "studio",
    [claude, antigravity].map((item) => ({ ...item, queueState: "available" })),
  );
  const gate = Promise.withResolvers<void>();
  const calls: string[] = [];
  host.install = async (provider) => {
    calls.push(provider);
    await gate.promise;
    return { ok: true };
  };
  store.setTargets([host]);
  await Promise.all([store.load(), store.refreshAll()]);
  const request = store.update(rows());
  assert.deepEqual(calls, ["claude", "antigravity"]);
  assert.deepEqual(
    rows().map((r) => r.status),
    ["updating", "queued"],
  );
  gate.resolve();
  await request;
  assert.deepEqual(
    rows().map((r) => r.status),
    ["done", "done"],
  );
});

test("an app restart cannot install a different release than the one selected", async (t) => {
  const { store, rows } = setup(t);
  const host = computer("studio", [], ready);
  store.setTargets([host]);
  await Promise.all([store.load(), store.refreshAll()]);
  host.app = async () => ({ ...ready, version: "1.0.2" });
  await store.update(rows());
  assert.match(rows()[0]?.error ?? "", /no longer ready/);
  await store.refreshAll();
  assert.equal(rows()[0]?.version, "1.0.2");
  assert.equal(rows()[0]?.status, "available");
});

test("a full refresh behind CLI progress reads the app once for concurrent requests", async (t) => {
  const { store, rows } = setup(t);
  const host = computer("studio", [{ ...claude, queueState: "updating" }]);
  store.setTargets([host]);
  await Promise.all([store.load(), store.refreshAll()]);
  const gate = Promise.withResolvers<ProviderUpdate[]>();
  let reads = 0;
  host.app = async () => {
    reads++;
    return ready;
  };
  host.providers = () => gate.promise;
  const progress = store.refresh(host, true);
  const requests = [store.refreshHost(host.id), store.refreshAll()];
  assert.equal(reads, 0);
  gate.resolve([]);
  await Promise.all([progress, ...requests]);
  assert.equal(reads, 1);
  assert.deepEqual(
    rows().map((row) => row.tool),
    ["milagre"],
  );
});

test("only a successful provider read clears a failed CLI while Milagre downloads", async (t) => {
  const { store, rows } = setup(t);
  const host = computer("studio", [claude], { ...ready, status: "downloading", progress: 33 });
  host.install = async () => ({ ok: false, error: "Interrupted" });
  store.setTargets([host]);
  await Promise.all([store.load(), store.refreshAll()]);
  await store.update(rows());
  host.providers = async () => {
    throw new Error("Offline");
  };
  await store.refreshAll();
  await store.refresh(host, true);
  assert.equal(rows().find((row) => row.tool === "claude")?.error, "Interrupted");
  host.providers = async () => [];
  await store.refreshAll();
  assert.deepEqual(
    rows().map((row) => row.tool),
    ["milagre"],
  );
});

test("replacing a connection discards its queued restart and ignores its outstanding CLI result", async (t) => {
  const { store, rows } = setup(t);
  const old = computer("studio", [claude], ready);
  const gate = Promise.withResolvers<{ ok: boolean }>();
  old.install = () => gate.promise;
  let restarts = 0;
  old.restart = async () => restarts++;
  store.setTargets([old]);
  await Promise.all([store.load(), store.refreshAll()]);
  const active = store.update(rows());
  const next = { ...computer("studio", [claude], ready), connection: {} };
  store.setTargets([next]);
  await store.refreshAll();
  gate.resolve({ ok: true });
  await active;
  assert.deepEqual(
    rows().map((row) => row.status),
    ["available", "available"],
  );
  assert.equal(restarts, 0);
});

test("a busy computer stays visible and does not block an independent restart", async (t) => {
  const { store, rows } = setup(t);
  const slow = computer("studio", [claude, antigravity]);
  const other = computer("laptop", [], ready);
  const gate = Promise.withResolvers<{ ok: boolean }>();
  const calls: string[] = [];
  slow.install = (tool) => {
    calls.push(tool);
    return gate.promise;
  };
  other.restart = async (version) => calls.push(version);
  store.setTargets([slow, other]);
  await Promise.all([store.load(), store.refreshAll()]);
  const active = store.update(rows().slice(0, 1));
  store.snooze("studio");
  store.snooze("studio", "claude");
  assert.equal(store.isSnoozed("studio", "claude"), false);
  await store.update(rows());
  assert.deepEqual(calls, ["claude", "1.0.1"]);
  gate.resolve({ ok: true });
  await active;
});

test("a snoozed offer started elsewhere becomes visible for progress polling", async (t) => {
  const { store, rows } = setup(t);
  const host = computer("studio", [claude]);
  store.setTargets([host]);
  await Promise.all([store.load(), store.refreshAll()]);
  store.snooze("studio");
  assert.deepEqual(rows(), []);
  host.providers = async () => [{ ...claude, queueState: "updating" }];
  await store.refreshAll();
  assert.equal(rows()[0]?.status, "updating");
  host.providers = async () => [];
  store.follow();
  await store.refresh(host, true);
  assert.deepEqual(rows(), []);
});
