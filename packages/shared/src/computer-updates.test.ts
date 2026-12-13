import test from "node:test";
import assert from "node:assert/strict";
import { RESTART_GIVE_UP_MS, type HostUpdate } from "./app-update.ts";
import { ComputerUpdates, groupUpdateAction, offers, SNOOZE_MS, updateAction, type UpdateTarget } from "./computer-updates.ts";
import type { ProviderUpdate } from "./provider-update-view.ts";

const claude: ProviderUpdate = { provider: "claude", installedVersion: "2.1.3", version: "2.1.4" };
const antigravity: ProviderUpdate = { provider: "antigravity", installedVersion: "1.2.3", version: "1.3.0" };
const ready: HostUpdate = { current: "1.0.0", version: "1.0.1", status: "downloaded", progress: 100 };
function computer(id: string, providers: ProviderUpdate[], app: HostUpdate = null): UpdateTarget {
  return {
    id,
    name: id,
    local: id === "local",
    outcome: async () => null,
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

test("a separate local restart waits until previously accepted remote work is dispatched", async (t) => {
  const { store, rows } = setup(t);
  const local = computer("local", [], ready);
  const holds: boolean[] = [];
  local.holdQuit = (pending) => {
    holds.push(pending);
    return true;
  };
  const remote = computer("studio", [claude], ready);
  const cli = Promise.withResolvers<void>();
  const sent = Promise.withResolvers<void>();
  const accepted = Promise.withResolvers<void>();
  const calls: string[] = [];
  remote.install = async () => {
    await cli.promise;
    return { ok: true };
  };
  remote.restart = async () => {
    calls.push("studio");
    sent.resolve();
    await accepted.promise;
  };
  local.restart = async () => calls.push("local");
  store.setTargets([local, remote]);
  await Promise.all([store.load(), store.refreshAll()]);
  const checked = Promise.withResolvers<void>();
  local.app = async () => {
    checked.resolve();
    return ready;
  };
  const first = store.update(rows().filter((row) => row.host === "studio"));
  const second = store.update(rows().filter((row) => row.host === "local"));
  await checked.promise;
  cli.resolve();
  await sent.promise;
  assert.deepEqual(holds, [true]);
  assert.deepEqual(calls, ["studio"]);
  accepted.resolve();
  await Promise.all([first, second]);
  assert.deepEqual(calls, ["studio", "local"]);
  assert.deepEqual(holds, [true, false]);
});

test("a queued restart waits for a transient disconnect and verifies the same pairing when it returns", async (t) => {
  const { store, rows } = setup(t);
  const host = computer("studio", [claude], ready);
  const offline = { ...host, offline: true };
  const done = Promise.withResolvers<void>();
  const installed = Promise.withResolvers<void>();
  let restarts = 0;
  host.install = async () => {
    await done.promise;
    return { ok: true };
  };
  host.restart = async () => restarts++;
  store.setTargets([host]);
  await Promise.all([store.load(), store.refreshAll()]);
  const unsubscribe = store.subscribe(() => {
    if (rows().some((row) => row.status === "done")) installed.resolve();
  });
  const first = store.update(rows());
  store.setTargets([offline]);
  done.resolve();
  await installed.promise;
  unsubscribe();
  assert.equal(restarts, 0);
  assert.equal(rows()[0]?.status, "queued");
  store.setTargets([host]);
  await first;
  assert.equal(restarts, 1);
  store.setTargets([offline]);
  assert.equal(rows()[0]?.status, "updating");
  assert.equal(rows()[0]?.version, ready.version);
  host.app = async () => ({ ...ready, current: "1.0.1", status: "up-to-date", version: null });
  store.setTargets([host]);
  await store.refreshAll();
  assert.equal(rows()[0]?.status, "done");
  assert.equal(restarts, 1);
});

test("a disconnected restart retains its original deadline but a replacement never inherits it", async (t) => {
  const { store, rows, advance } = setup(t);
  const host = computer("studio", [], ready);
  host.restart = async () => {};
  store.setTargets([host]);
  await Promise.all([store.load(), store.refreshAll()]);
  await store.update(rows());
  advance(RESTART_GIVE_UP_MS - 1);
  store.setTargets([{ ...host, offline: true }]);
  advance(1);
  assert.match(rows()[0]?.error ?? "", /hasn't come back/);
  store.setTargets([{ ...host, connection: {} }]);
  await store.refreshAll();
  assert.equal(rows()[0]?.status, "available");
});

test("a pre-restart error delayed by provider reads cannot fail the accepted restart", async (t) => {
  const { store, rows } = setup(t);
  const host = computer("studio", [], { ...ready, error: "Preparation failed" });
  host.restart = async () => {};
  store.setTargets([host]);
  await Promise.all([store.load(), store.refreshAll()]);
  const gate = Promise.withResolvers<ProviderUpdate[]>();
  host.providers = () => gate.promise;
  const stale = store.refreshAll();
  host.app = async () => ready;
  await store.update(rows());
  gate.resolve([]);
  await stale;
  assert.equal(rows()[0]?.status, "updating");
  host.app = async () => ({ ...ready, error: "New failure" });
  await store.refreshAll();
  assert.equal(rows()[0]?.error, "New failure");
});

test("a download retry with numeric progress reserves only its own computer for restart", async (t) => {
  const { store, rows } = setup(t);
  const host = computer("studio", [claude], { ...ready, status: "error", error: "Download failed" });
  const other = computer("laptop", [claude]);
  const gate = Promise.withResolvers<HostUpdate>();
  const calls: string[] = [];
  host.check = () => gate.promise;
  host.restart = async () => calls.push("restart");
  for (const target of [host, other])
    target.install = async () => {
      calls.push(target.id);
      return { ok: true };
    };
  store.setTargets([host, other]);
  await Promise.all([store.load(), store.refreshAll()]);
  const retry = store.update(rows().filter((row) => row.tool === "milagre"));
  host.app = async () => ({ ...ready, status: "downloading", progress: 75 });
  await store.refreshAll();
  assert.equal(rows()[0]?.percent, 75);
  assert.equal(updateAction(rows()).busy, true);
  await store.update(rows());
  gate.resolve(ready);
  await retry;
  assert.deepEqual(calls, ["laptop", "restart"]);
});

test("offline work stays visible without disabling Update All for online computers", async (t) => {
  const { store, rows } = setup(t);
  const remote = computer("studio", [claude]);
  const other = computer("laptop", [antigravity]);
  const gate = Promise.withResolvers<{ ok: boolean }>();
  remote.install = () => gate.promise;
  store.setTargets([remote, other]);
  await Promise.all([store.load(), store.refreshAll()]);
  const active = store.update(rows().slice(0, 1));
  store.setTargets([{ ...remote, offline: true }, other]);
  assert.equal(rows()[0]?.status, "updating");
  const action = groupUpdateAction(store.snapshot());
  assert.equal(action.busy, false);
  assert.equal(action.label, "Update All");
  assert.deepEqual(
    action.pending.map((row) => row.host),
    ["laptop"],
  );
  gate.resolve({ ok: true });
  await active;
});

test("the completion displays the installed version and retires the selected offer", async (t) => {
  const { store, rows, advance } = setup(t);
  const host = computer("studio", [claude]);
  host.install = async () => ({ ok: true, version: "2.1.5" });
  store.setTargets([host]);
  await Promise.all([store.load(), store.refreshAll()]);
  await store.update(rows());
  assert.deepEqual(
    rows().map(({ from, version, status }) => [from, version, status]),
    [["2.1.3", "2.1.5", "done"]],
  );
  advance(1201);
  assert.deepEqual(rows(), []);
});

test("a known unsent restart becomes retryable when its computer reconnects", async (t) => {
  const { store, rows } = setup(t);
  const host = computer("studio", [], ready);
  let sent = 0;
  host.restart = async () => {
    if (!sent++) {
      store.setTargets([{ ...host, offline: true }]);
      throw new Error("The command was not sent.");
    }
  };
  store.setTargets([host]);
  await Promise.all([store.load(), store.refreshAll()]);
  await store.update(rows());
  store.setTargets([host]);
  await store.refreshAll();
  assert.equal(rows()[0]?.status, "failed");
  assert.match(rows()[0]?.error ?? "", /not sent/);
  await store.update(rows());
  assert.equal(sent, 2);
  assert.equal(rows()[0]?.status, "updating");
});

test("a lost acknowledgement keeps the quit hold until the restart is observed", async (t) => {
  const { store, rows } = setup(t);
  const local = computer("local", []);
  const host = computer("studio", [], ready);
  const holds: boolean[] = [];
  local.holdQuit = (pending) => {
    holds.push(pending);
    return true;
  };
  host.restart = async () => ({ delivery: "unknown" });
  store.setTargets([local, host]);
  await Promise.all([store.load(), store.refreshAll()]);
  await store.update(rows());
  assert.equal(rows()[0]?.status, "updating");
  assert.deepEqual(holds, [true]);
  host.app = async () => ({ ...ready, current: "1.0.1", status: "up-to-date", version: null });
  await store.refreshAll();
  assert.equal(rows()[0]?.status, "done");
  assert.deepEqual(holds, [true, false]);
});

test("a retry keeps its original download deadline while disconnected and during the final read", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const expiry of ["offline", "reading", "on time"]) {
    const { store, rows, advance } = setup(t);
    const host = computer("studio", [], { ...ready, status: "error", error: "Interrupted" });
    let restarts = 0;
    const checking = Promise.withResolvers<void>();
    host.check = async () => {
      checking.resolve();
      return { ...ready, status: "downloading" };
    };
    host.restart = async () => restarts++;
    store.setTargets([host]);
    await Promise.all([store.load(), store.refreshAll()]);
    const request = store.update(rows());
    await checking.promise;
    await Promise.resolve();
    advance(1000);
    store.setTargets([{ ...host, offline: true }]);
    t.mock.timers.tick(2000);
    await Promise.resolve();
    advance(RESTART_GIVE_UP_MS - (expiry === "offline" ? 1000 : 1001));
    const read = Promise.withResolvers<HostUpdate>();
    host.app = () => read.promise;
    store.setTargets([host]);
    await Promise.resolve();
    if (expiry === "reading") advance(1);
    read.resolve(ready);
    await request;
    assert.equal(restarts, expiry === "on time" ? 1 : 0, expiry);
    if (expiry !== "on time") assert.match(rows()[0]?.error ?? "", /longer than expected/);
    store.stop();
  }
});

test("a lost CLI reply keeps the quit hold and queued restart until this request has a terminal outcome", async (t) => {
  const { store, rows } = setup(t);
  const local = computer("local", []);
  const host = computer("studio", [claude], ready);
  const events: string[] = [];
  local.holdQuit = (hold) => {
    events.push(hold ? "hold" : "release");
    return true;
  };
  host.restart = async () => events.push("restart");
  const id = crypto.randomUUID();
  host.createRequestId = () => id;
  host.install = async (_tool, _version, requestId) => {
    assert.equal(requestId, id);
    return { ok: false, delivery: "unknown" };
  };
  store.setTargets([local, host]);
  await Promise.all([store.load(), store.refreshAll()]);
  const checking = Promise.withResolvers<void>();
  host.outcome = async (requestId) => {
    checking.resolve();
    assert.equal(requestId, id);
    return { status: "pending" };
  };
  host.providers = async () => [{ ...claude, queueState: "available" }];
  const update = store.update(rows());
  await checking.promise;
  await store.refreshAll();
  assert.deepEqual(events, ["hold"]);
  assert.equal(rows().find((row) => row.tool === "claude")?.status, "updating");
  store.setTargets([local, { ...host, offline: true }]);
  assert.deepEqual(events, ["hold"]);
  host.outcome = async () => ({ status: "failed", error: "Installer failed" });
  store.setTargets([local, host]);
  await store.refreshAll();
  await update;
  assert.deepEqual(events, ["hold", "restart", "release"]);
  assert.equal(rows().find((row) => row.tool === "claude")?.error, "Installer failed");
});

test("observed progress survives disconnect, ignores stale reads and refreshes only the same pairing", async (t) => {
  const { store, rows } = setup(t);
  const host = { ...computer("studio", [{ ...claude, progress: { phase: "download", received: 4, total: 10 } }]), connection: {} };
  store.setTargets([host]);
  await Promise.all([store.load(), store.refreshAll()]);
  const observed = rows();
  assert.equal(observed[0]?.percent, 40);
  const pending = Promise.withResolvers<ProviderUpdate[]>();
  host.providers = () => pending.promise;
  const stale = store.refreshAll();
  store.setTargets([{ ...host, offline: true }]);
  pending.resolve([]);
  await stale;
  assert.deepEqual(rows(), observed);
  assert.equal(store.snapshot()[0]?.target.offline, true);
  const refreshed = Promise.withResolvers<void>();
  host.providers = async () => {
    refreshed.resolve();
    return [{ ...claude, progress: { phase: "download", received: 8, total: 10 } }];
  };
  store.setTargets([host]);
  await refreshed.promise;
  await store.refreshAll();
  assert.equal(rows()[0]?.percent, 80);
  store.setTargets([{ ...host, offline: true, connection: {} }]);
  assert.deepEqual(rows(), []);
});

test("after a lost reply a stale offer cannot override verified installation or extend the deadline", async (t) => {
  for (const completes of [true, false]) {
    const { store, rows, advance } = setup(t);
    const host = computer("studio", [claude]);
    const checking = Promise.withResolvers<void>();
    host.install = async () => ({ ok: false, delivery: "unknown" });
    host.outcome = async () => {
      checking.resolve();
      return null;
    };
    store.setTargets([host]);
    await Promise.all([store.load(), store.refreshAll()]);
    const request = store.update(rows());
    await checking.promise;
    await store.refreshAll();
    advance(RESTART_GIVE_UP_MS - 1);
    assert.equal(rows()[0]?.status, "updating");
    if (completes) {
      host.outcome = async () => ({ status: "installed", version: "2.1.5" });
      await store.refreshAll();
      assert.equal(rows()[0]?.status, "done");
      assert.equal(rows()[0]?.version, "2.1.5");
    } else {
      host.outcome = async () => ({ status: "pending" });
      await store.refreshAll();
      advance(1);
      assert.equal(rows()[0]?.status, "failed");
      assert.match(rows()[0]?.error ?? "", /Could not confirm/);
    }
    await request;
  }
});
