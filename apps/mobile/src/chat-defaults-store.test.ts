import assert from "node:assert/strict";
import test from "node:test";
import { createChatDefaultsStore } from "./chat-defaults-store.ts";

test("new Chat choices survive a fresh store, scoped by computer and Project, without Linear", async () => {
  const data = new Map<string, string>();
  const storage = {
    getItemAsync: async (key: string) => data.get(key) ?? null,
    setItemAsync: async (key: string, value: string) => {
      data.set(key, value);
    },
  };
  const first = createChatDefaultsStore(storage);
  await first.saveTarget("mac", "/a", { isolation: "worktree", baseBranch: "release", linearIssue: "ENG-1" } as never);
  await first.saveModel({ provider: "claude", model: "opus", effort: "high", fastMode: true, pickedOn: "codex", linearIssue: "ENG-1" } as never);
  const reopened = createChatDefaultsStore(storage);
  await Promise.all([reopened.loadTarget("mac", "/a"), reopened.loadTarget("other-mac", "/a"), reopened.loadTarget("mac", "/b"), reopened.loadModel()]);
  assert.deepEqual(reopened.readTarget("mac", "/a"), { isolation: "worktree", baseBranch: "release" });
  assert.deepEqual(reopened.readTarget("other-mac", "/a"), { isolation: "worktree" });
  assert.deepEqual(reopened.readTarget("mac", "/b"), { isolation: "worktree" });
  assert.deepEqual(reopened.readModel(), { provider: "claude", model: "opus", effort: "high", fastMode: true, ultracode: false });
  assert.ok([...data.values()].every((value) => !value.includes("ENG-1") && !value.includes("pickedOn")));
});

test("immediate reads keep the latest pick while writes are pending", async () => {
  const data = new Map<string, string>();
  const store = createChatDefaultsStore({
    getItemAsync: async (key) => data.get(key) ?? null,
    setItemAsync: async (key, value) => {
      data.set(key, value);
    },
  });
  const saving = store.saveTarget("mac", "/a", { isolation: "worktree" });
  const latest = store.saveTarget("mac", "/a", { baseBranch: "release" });
  assert.deepEqual(store.readTarget("mac", "/a"), { isolation: "worktree", baseBranch: "release" });
  await Promise.all([saving, latest]);
  const reopened = createChatDefaultsStore({ getItemAsync: async (key) => data.get(key) ?? null, setItemAsync: async () => {} });
  await reopened.loadTarget("mac", "/a");
  assert.deepEqual(reopened.readTarget("mac", "/a"), {
    isolation: "worktree",
    baseBranch: "release",
  });
});

test("corrupt or unavailable storage falls back without blocking new Chats", async () => {
  for (const getItem of [
    () => "null",
    () => "{",
    () => '{"provider":"unknown"}',
    () => {
      throw new Error("locked");
    },
  ]) {
    const store = createChatDefaultsStore({
      getItemAsync: async () => getItem(),
      setItemAsync: async () => {
        throw new Error("locked");
      },
    });
    await Promise.all([store.loadModel(), store.loadTarget("mac", "/a")]);
    assert.equal(store.readModel(), null);
    assert.deepEqual(store.readTarget("mac", "/a"), { isolation: "local" });
    await store.saveTarget("mac", "/a", { isolation: "worktree" });
    assert.deepEqual(store.readTarget("mac", "/a"), { isolation: "worktree" });
  }
});

test("the last new Chat's Project survives a fresh store", async () => {
  const data = new Map<string, string>();
  const storage = {
    getItemAsync: async (key: string) => data.get(key) ?? null,
    setItemAsync: async (key: string, value: string) => {
      data.set(key, value);
    },
  };
  const first = createChatDefaultsStore(storage);
  assert.equal(first.readLastProject(), null);
  await first.saveLastProject("mac", "/a");
  await first.saveLastProject("other-mac", "/b");
  const reopened = createChatDefaultsStore(storage);
  await reopened.loadLastProject();
  assert.deepEqual(reopened.readLastProject(), { hostId: "other-mac", projectPath: "/b" });
  data.set("milagre.chat-last-project.v1", '{"hostId":1}');
  const corrupt = createChatDefaultsStore(storage);
  await corrupt.loadLastProject();
  assert.equal(corrupt.readLastProject(), null);
});

test("the computer last used for a new Chat is kept apart from its Project, falling back to the last Project's", async () => {
  const data = new Map<string, string>();
  const storage = { getItemAsync: async (key: string) => data.get(key) ?? null, setItemAsync: async (key: string, value: string) => void data.set(key, value) };
  const store = createChatDefaultsStore(storage);
  assert.equal(store.readLastComputer(), null);
  await store.saveLastProject("mac", "/a");
  assert.equal(store.readLastComputer(), "mac", "a phone from before keeps its last Project's computer");
  // A Chat without a Project moves the computer only: New Chat still opens the last real Project.
  await store.saveLastComputer("deer");
  const reopened = createChatDefaultsStore(storage);
  await Promise.all([reopened.loadLastComputer(), reopened.loadLastProject()]);
  assert.equal(reopened.readLastComputer(), "deer");
  assert.deepEqual(reopened.readLastProject(), { hostId: "mac", projectPath: "/a" });
});

test("render reads never open storage and concurrent hydration reads each key once", async () => {
  const reads: string[] = [];
  const store = createChatDefaultsStore({
    async getItemAsync(key) {
      reads.push(key);
      return null;
    },
    async setItemAsync() {},
  });
  assert.deepEqual(store.readTarget("mac", "/a"), { isolation: "local" });
  assert.deepEqual(reads, []);
  await Promise.all([store.loadTarget("mac", "/a"), store.loadTarget("mac", "/a")]);
  await store.loadTarget("mac", "/a");
  assert.equal(reads.length, 2);
  assert.equal(new Set(reads).size, 2);
});
