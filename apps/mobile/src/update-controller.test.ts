import assert from "node:assert/strict";
import { test } from "node:test";
import { createUpdateController, watchUpdates, type FoundUpdate } from "./update-controller.ts";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

function setup(runningUpdateId?: string) {
  let now = 0,
    checks = 0,
    downloads = 0,
    reloads = 0;
  let id: string | null = "first",
    downloadFails = false,
    downloadRefused = false,
    reloadFails = false,
    checkFails = false;
  const controller = createUpdateController({
    enabled: true,
    runningUpdateId,
    now: () => now,
    check: async () => {
      checks++;
      if (checkFails) throw new Error("Offline");
      if (!id) return null;
      return {
        id,
        download: async () => {
          downloads++;
          if (downloadFails) throw new Error("Offline");
          return !downloadRefused;
        },
      };
    },
    reload: async () => {
      reloads++;
      if (reloadFails) throw new Error("Reload failed");
    },
  });
  return {
    controller,
    counts: () => ({ checks, downloads, reloads }),
    advance: (ms: number) => {
      now += ms;
    },
    release: (value: string | null) => {
      id = value;
    },
    failDownload: (value: boolean) => {
      downloadFails = value;
    },
    refuseDownload: (value: boolean) => {
      downloadRefused = value;
    },
    failReload: (value: boolean) => {
      reloadFails = value;
    },
    failCheck: (value: boolean) => {
      checkFails = value;
    },
  };
}

test("downloads an update while the app stays open and reloads only on request", async () => {
  const { controller, counts } = setup();
  await controller.check();
  assert.equal(controller.get().status, "ready");
  assert.equal(controller.get().updateId, "first");
  assert.deepEqual(counts(), { checks: 1, downloads: 1, reloads: 0 });
  await controller.check(true);
  assert.equal(counts().checks, 2, "a pending update must still check for newer releases");
  assert.equal(counts().downloads, 1, "the same release is not downloaded twice");
  await controller.install();
  assert.equal(counts().reloads, 1);
  assert.equal(controller.get().status, "restarting");
  await controller.install();
  assert.equal(counts().reloads, 1);
});

test("a newer release replaces the one already downloaded", async () => {
  const { controller, release, counts } = setup();
  await controller.check();
  release("second");
  await controller.check(true);
  assert.equal(controller.get().status, "ready");
  assert.equal(controller.get().updateId, "second");
  assert.equal(counts().downloads, 2);
});

test("an offline check or no newer release keeps a pending update ready", async () => {
  const { controller, failCheck, release } = setup();
  await controller.check();
  failCheck(true);
  await controller.check(true);
  assert.equal(controller.get().status, "ready");
  failCheck(false);
  release(null);
  await controller.check(true);
  assert.equal(controller.get().status, "ready");
});

test("the release the app already runs is up to date", async () => {
  const { controller, release, counts } = setup("installed");
  release("installed");
  await controller.check(true);
  assert.equal(controller.get().status, "up-to-date");
  assert.equal(counts().downloads, 0);
  release("newer");
  await controller.check(true);
  assert.equal(controller.get().status, "ready");
  assert.equal(controller.get().updateId, "newer");
});

test("overlapping checks share a download and expose its progress", async () => {
  const download = deferred<boolean>();
  let downloads = 0;
  const controller = createUpdateController({
    enabled: true,
    check: async (): Promise<FoundUpdate> => ({
      id: "one",
      download: () => {
        downloads++;
        return download.promise;
      },
    }),
    reload: async () => {},
  });
  const first = controller.check();
  const second = controller.check();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(controller.get().status, "downloading");
  assert.equal(downloads, 1);
  download.resolve(true);
  await Promise.all([first, second]);
  assert.equal(controller.get().status, "ready");
});

test("throttles foreground checks but an explicit retry bypasses the wait", async () => {
  const { controller, release, advance, counts } = setup();
  release(null);
  await controller.check();
  await controller.check();
  advance(59999);
  await controller.check();
  assert.equal(counts().checks, 1);
  advance(1);
  await controller.check();
  assert.equal(counts().checks, 2);
  await controller.check(true);
  assert.equal(counts().checks, 3);
  assert.equal(controller.get().status, "up-to-date");
  await controller.install();
  assert.equal(counts().reloads, 0);
});

test("failed downloads can retry and a failed reload keeps the downloaded update ready", async () => {
  const { controller, failDownload, failReload, counts } = setup();
  failDownload(true);
  await controller.check();
  assert.equal(controller.get().status, "error");
  assert.ok(controller.get().error);
  failDownload(false);
  await controller.check(true);
  assert.equal(controller.get().status, "ready");
  failReload(true);
  await controller.install();
  assert.equal(controller.get().status, "ready");
  assert.ok(controller.get().error);
  failReload(false);
  await controller.install();
  assert.equal(controller.get().status, "restarting");
  assert.deepEqual(counts(), { checks: 2, downloads: 2, reloads: 2 });
});

test("does not offer reload when the download was refused", async () => {
  const { controller, refuseDownload } = setup();
  refuseDownload(true);
  await controller.check();
  assert.equal(controller.get().status, "error");
});

test("offline checks do not show a false update notice and recover on the next check", async () => {
  const { controller, failCheck, advance } = setup();
  failCheck(true);
  await controller.check();
  assert.equal(controller.get().status, "idle");
  failCheck(false);
  advance(60000);
  await controller.check();
  assert.equal(controller.get().status, "ready");
});

test("a late check cannot hide or replace an update already being applied", async () => {
  const { controller } = setup();
  await controller.check();
  const checking = deferred<FoundUpdate | null>();
  let reloads = 0;
  const late = createUpdateController({
    enabled: true,
    check: () => checking.promise,
    reload: async () => {
      reloads++;
    },
  });
  const pending = late.check();
  const installing = late.install();
  checking.resolve(null);
  await Promise.all([pending, installing]);
  assert.equal(reloads, 0, "nothing was downloaded, so there is nothing to apply");
  const installed = controller.install();
  assert.equal(controller.get().status, "restarting", "a tap is acknowledged before the reload finishes");
  await controller.check(true);
  await installed;
  assert.equal(controller.get().status, "restarting");
});

test("development builds never call the update APIs", async () => {
  const unexpected = async () => {
    assert.fail("updates are disabled");
  };
  const controller = createUpdateController({ enabled: false, check: unexpected, reload: unexpected });
  await controller.check(true);
  await controller.install();
  assert.equal(controller.get().status, "disabled");
});

test("manual checks report progress, no update, and a retryable connection failure", async () => {
  const checking = deferred<FoundUpdate | null>();
  const controller = createUpdateController({ enabled: true, check: () => checking.promise, reload: async () => {} });
  const pending = controller.check(true);
  assert.equal(controller.get().status, "checking");
  checking.resolve(null);
  await pending;
  assert.equal(controller.get().status, "up-to-date");
  const failing = setup();
  failing.failCheck(true);
  await failing.controller.check(true);
  assert.equal(failing.controller.get().status, "check-error");
  assert.ok(failing.controller.get().error);
  failing.failCheck(false);
  await failing.controller.check(true);
  assert.equal(failing.controller.get().status, "ready");
});

test("checks in the foreground and cleans up both its timer and app-state listener", async () => {
  const state = setup();
  state.release(null);
  let active = true,
    tick = () => {},
    changed = () => {},
    timerRemoved = false,
    listenerRemoved = false;
  const stop = watchUpdates(state.controller, {
    active: () => active,
    watchActive: (listener) => {
      changed = listener;
      return () => {
        listenerRemoved = true;
      };
    },
    schedule: (refresh, delay) => {
      assert.ok(delay >= 15 * 60000);
      tick = refresh;
      return () => {
        timerRemoved = true;
      };
    },
  });
  await Promise.resolve();
  assert.equal(state.counts().checks, 1);
  active = false;
  state.advance(15 * 60000);
  tick();
  changed();
  await Promise.resolve();
  assert.equal(state.counts().checks, 1);
  active = true;
  changed();
  await Promise.resolve();
  assert.equal(state.counts().checks, 2);
  stop();
  state.advance(15 * 60000);
  tick();
  changed();
  await Promise.resolve();
  assert.equal(state.counts().checks, 2);
  assert.ok(timerRemoved && listenerRemoved);
});
