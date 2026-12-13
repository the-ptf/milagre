import assert from "node:assert/strict";
import test from "node:test";
import { createOutbox, canCancelOutbox, queuedChat, taskRecoveryTarget, unsentOutboxItem } from "./outbox.mjs";

const input = (id, patch = {}) => ({
  id,
  computerId: "studio",
  computerName: "Studio",
  owner: "/p",
  conversation: "chat:4",
  request: { sessionId: 4, body: id, images: [], files: [] },
  attachments: [],
  ...patch,
});
function disk(initial = null) {
  let saved = initial;
  return {
    read: async () => structuredClone(saved),
    write: async (next) => {
      saved = structuredClone(next);
    },
    saved: () => structuredClone(saved),
  };
}
const lost = () => Object.assign(new Error("Reply lost"), { retry: "unknown" });
const isTaskChat = async (item, sessionId, taskId) => item.computerId === "studio" && item.owner === "/p" && sessionId === 9 && taskId === "task";

test("enqueue is acknowledged only after persistence; failure keeps the queue unchanged", async () => {
  const storage = disk();
  const box = createOutbox({ storage, available: () => false, deliver: async () => assert.fail() });
  await box.enqueue(input("one", { attachments: [{ name: "a.txt", base64: "YWJj" }] }));
  assert.equal(storage.saved().items[0].attachments[0].base64, "YWJj");
  storage.write = async () => {
    throw new Error("disk full");
  };
  await assert.rejects(box.enqueue(input("two")), /disk full/);
  assert.deepEqual(
    box.getSnapshot().items.map((item) => item.id),
    ["one"],
  );
  assert.match(box.getSnapshot().error, /Could not save/);
});

test("offline messages survive restart and deliver in order, without blocking another computer", async () => {
  const storage = disk();
  const first = createOutbox({ storage, available: () => false, deliver: async () => assert.fail() });
  await first.enqueue(input("one"));
  await first.enqueue(input("two"));
  await first.enqueue(input("other", { computerId: "other" }));
  const sent = [];
  let online = false;
  const box = createOutbox({
    storage,
    available: (item) => online || item.computerId === "other",
    deliver: async (item) => {
      sent.push(item.id);
      return { sessionId: 4 };
    },
  });
  await box.flush();
  assert.deepEqual(sent, ["other"]);
  online = true;
  await Promise.all([box.flush(), box.flush()]);
  assert.deepEqual(sent, ["other", "one"]);
  await box.flush();
  assert.deepEqual(sent, ["other", "one", "two"]);
  assert.ok(box.getSnapshot().items.every((item) => item.status === "sent"));
});

test("lost acknowledgement and restart retain the message id for receipt reconciliation", async () => {
  const storage = disk();
  const receipts = new Set();
  let turns = 0;
  const deliver = async (item, update) => {
    if (receipts.has(item.id)) return { sessionId: 4 };
    await update({ phase: "dispatching" });
    receipts.add(item.id);
    turns++;
    throw lost();
  };
  const box = createOutbox({ storage, available: () => true, deliver });
  await box.enqueue(input("once"));
  await box.flush();
  assert.equal(box.getSnapshot().items[0].status, "queued");
  assert.equal(canCancelOutbox(box.getSnapshot().items[0]), false);
  await assert.rejects(box.remove("once"), /Delivery may already/);
  const restored = createOutbox({ storage, available: () => true, deliver });
  await restored.flush();
  assert.equal(turns, 1);
  assert.equal(restored.getSnapshot().items[0].status, "sent");
});

test("cancelled messages do not return after restart; cancellation cannot race an active send", async () => {
  const storage = disk();
  let release;
  let started;
  const entered = new Promise((resolve) => {
    started = resolve;
  });
  const box = createOutbox({
    storage,
    available: () => true,
    deliver: () =>
      new Promise((resolve) => {
        release = resolve;
        started();
      }),
  });
  await box.enqueue(input("cancel"));
  await box.remove("cancel");
  assert.deepEqual(storage.saved().items, []);
  await box.enqueue(input("active"));
  const flushing = box.flush();
  await entered;
  await assert.rejects(box.remove("active"), /Delivery may already/);
  release({ sessionId: 4 });
  await flushing;
  await box.remove("active");
  const restored = createOutbox({ storage, available: () => true, deliver: async () => assert.fail() });
  await restored.flush();
  assert.deepEqual(restored.getSnapshot().items, []);
});

test("uncertain Worktree creation never replays, and can recover to an explicitly selected Chat", async () => {
  const storage = disk();
  let attempts = 0;
  const box = createOutbox({
    storage,
    available: () => true,
    deliver: async (item, update) => {
      attempts++;
      if (item.request.sessionId === 9) return { sessionId: 9 };
      await update({ phase: "creating" });
      throw lost();
    },
  });
  await box.enqueue(
    input("create", { createWorktree: { projectPath: "/p", baseBranch: "main" }, request: { sessionId: null, body: "create", images: [], files: [] } }),
  );
  await box.flush();
  await box.flush();
  assert.equal(attempts, 1);
  assert.equal(box.getSnapshot().items[0].status, "failed");
  await assert.rejects(box.retry("create"), /may have finished/);
  await box.recover("create", { sessionId: 9, worktreeId: 8 });
  assert.equal(box.getSnapshot().items[0].status, "sent");
  assert.equal(attempts, 2);
});

test("restart during creation pauses; restart during send reconciles; corrupted storage is never overwritten", async () => {
  const storage = disk({
    version: 1,
    revision: 2,
    items: [
      { ...input("creating"), status: "sending", phase: "creating" },
      { ...input("sending", { computerId: "other" }), status: "sending", phase: "dispatching" },
    ],
  });
  const sent = [];
  const box = createOutbox({
    storage,
    available: () => true,
    deliver: async (item) => {
      sent.push(item.id);
      return { sessionId: 4 };
    },
  });
  await box.flush();
  assert.deepEqual(sent, ["sending"]);
  assert.equal(box.getSnapshot().items[0].status, "failed");
  let written = false;
  const corrupt = createOutbox({
    storage: {
      read: async () => {
        throw new Error("bad JSON");
      },
      write: async () => {
        written = true;
      },
    },
    available: () => true,
    deliver: async () => assert.fail(),
  });
  await assert.rejects(corrupt.enqueue(input("lost")), /bad JSON/);
  assert.equal(written, false);
  assert.match(corrupt.getSnapshot().error, /saved queue has been kept/);
});

test("a failed write after remote acceptance stops delivery until storage recovers", async () => {
  const storage = disk();
  const write = storage.write;
  let accepted = false;
  const box = createOutbox({
    storage,
    available: () => true,
    deliver: async (_item, update) => {
      await update({ phase: "dispatching" });
      accepted = true;
      storage.write = async () => {
        throw new Error("full");
      };
      return { sessionId: 4 };
    },
  });
  await box.enqueue(input("saved-on-host"));
  await box.flush();
  assert.equal(accepted, true);
  assert.match(box.getSnapshot().error, /Could not save/);
  storage.write = write;
  await box.retryStorage();
  assert.equal(box.getSnapshot().items[0].status, "queued");
  assert.equal(box.getSnapshot().items[0].phase, "dispatching");
});

test("malformed records block the queue without overwriting persisted messages", async () => {
  const storage = disk({ version: 1, revision: 4, items: [{ id: "broken" }] });
  const box = createOutbox({ storage, available: () => true, deliver: async () => assert.fail() });
  await assert.rejects(box.enqueue(input("new")), /cannot be read/);
  assert.equal(storage.saved().revision, 4);
  assert.equal(box.getSnapshot().loaded, false);
});

test("a definite pre-send setup failure can retry, and a failed lane does not hold another Chat", async () => {
  const storage = disk();
  const delivered = [];
  let interrupted = true;
  const box = createOutbox({
    storage,
    available: () => true,
    deliver: async (item, update) => {
      if (item.id === "first" && interrupted) {
        await update({ phase: "creating" });
        throw Object.assign(new Error("not sent"), { retry: "unsent" });
      }
      delivered.push(item.id);
      return { sessionId: 4 };
    },
  });
  await box.enqueue(input("first"));
  await box.enqueue(input("later"));
  await box.enqueue(input("other-chat", { conversation: "chat:9" }));
  await box.flush();
  assert.deepEqual(delivered, ["other-chat"]);
  assert.equal(box.getSnapshot().items[0].phase, "ready");
  assert.equal(canCancelOutbox(box.getSnapshot().items[0]), true);
  interrupted = false;
  await box.flush();
  await box.flush();
  assert.deepEqual(delivered, ["other-chat", "first", "later"]);
});

test("a recovered reply that fails before dispatch cannot block earlier or later messages in the replacement Chat", async () => {
  const storage = disk();
  const attempts = [];
  const replacement = (id) => input(id, { conversation: "chat:9", request: { ...input(id).request, sessionId: 9 } });
  let missing = true;
  const options = {
    isTaskChat,
    storage,
    available: () => true,
    deliver: async (item) => {
      attempts.push([item.id, item.request.sessionId]);
      if (item.id === "old" && missing) throw new Error("Missing attachment");
      return { sessionId: item.request.sessionId };
    },
  };
  const box = createOutbox(options);
  await box.enqueue(input("old", { taskId: "task" }));
  await box.flush();
  await box.enqueue(replacement("waiting"));
  await box.recover("old", { sessionId: 9, worktreeId: 8 });
  await box.flush();
  assert.deepEqual(attempts, [
    ["old", 4],
    ["waiting", 9],
    ["old", 9],
  ]);
  assert.deepEqual(
    storage.saved().items.map(({ id, status }) => [id, status]),
    [
      ["waiting", "sent"],
      ["old", "failed"],
    ],
  );
  const savedFailure = storage.saved().items.find((item) => item.id === "old");
  assert.equal(savedFailure.phase, "creating");
  assert.equal(savedFailure.request.sessionId, 9);
  assert.equal(canCancelOutbox(savedFailure), true);
  assert.match(savedFailure.error, /Update Milagre/);
  assert.equal(box.getSnapshot().items.find((item) => item.id === "old").phase, "ready");
  const restored = createOutbox(options);
  await restored.enqueue(replacement("later"));
  const firstInSavedChat = storage.saved().items.find((item) => item.conversation === "chat:9" && item.status !== "sent");
  assert.equal(firstInSavedChat.id, "later");
  await restored.flush();
  assert.deepEqual(attempts.at(-1), ["later", 9]);
  const failed = restored.getSnapshot().items.find((item) => item.id === "old");
  assert.equal(failed.status, "failed");
  assert.equal(failed.phase, "ready");
  assert.equal(failed.conversation, "chat:9");
  assert.equal(canCancelOutbox(failed), true);
  assert.equal(failed.error, "Missing attachment");
  missing = false;
  await restored.enqueue(replacement("before-retry"));
  await restored.retry("old");
  assert.equal(storage.saved().items.find((item) => item.id === "old").conversation, "chat:9");
  await restored.flush();
  assert.deepEqual(attempts.slice(-2), [
    ["before-retry", 9],
    ["old", 9],
  ]);
});

test("an upload timeout keeps a redirected reply ahead of later messages during automatic retry", async () => {
  const storage = disk();
  const attempts = [];
  let timeout = true;
  const options = {
    isTaskChat,
    storage,
    available: () => true,
    deliver: async (item) => {
      if (item.request.sessionId === 4) throw new Error("Archived");
      attempts.push(item.id);
      if (timeout) throw new Error("Timed out: upload");
      return { sessionId: item.request.sessionId };
    },
  };
  const box = createOutbox(options);
  await box.enqueue(input("old", { taskId: "task" }));
  await box.flush();
  await box.recover("old", { sessionId: 9, worktreeId: 8 });
  const [saved] = storage.saved().items;
  assert.equal(saved.status, "failed");
  assert.equal(saved.phase, "creating");
  assert.equal(saved.conversation, "chat:9");
  assert.equal(saved.request.expectedTaskId, "task");
  assert.match(saved.error, /Update Milagre/);
  const [waiting] = box.getSnapshot().items;
  assert.equal(waiting.status, "queued");
  assert.equal(waiting.phase, "ready");
  assert.equal(waiting.conversation, "chat:9");
  await box.enqueue(input("later", { conversation: "chat:9", request: { ...input("later").request, sessionId: 9 } }));
  const restored = createOutbox(options);
  timeout = false;
  await restored.flush();
  await restored.flush();
  assert.deepEqual(attempts, ["old", "old", "later"]);
});

test("an unsent redirect can be recovered again after retirement unless an earlier send was uncertain", async () => {
  for (const uncertain of [false, true]) {
    const storage = disk();
    let attempts = 0;
    const options = {
      isTaskChat,
      storage,
      available: () => true,
      deliver: async (item, update) => {
        if (item.request.sessionId === 4 || attempts === 2) throw new Error("Archived");
        await update({ phase: "dispatching" });
        if (++attempts === 1 && uncertain) throw lost();
        throw Object.assign(new Error("Offline"), { retry: "unsent" });
      },
    };
    const box = createOutbox(options);
    await box.enqueue(input("reply", { taskId: "task" }));
    await box.flush();
    await box.recover("reply", { sessionId: 9, worktreeId: 8 });
    await box.flush();
    const [waiting] = box.getSnapshot().items;
    assert.equal(waiting.status, "queued");
    assert.equal(waiting.phase, uncertain ? "dispatching" : "ready");
    assert.equal(waiting.error.includes("confirm delivery"), uncertain);
    const restored = createOutbox(options);
    await restored.flush();
    const [failed] = restored.getSnapshot().items;
    assert.equal(failed.status, "failed");
    assert.equal(canCancelOutbox(failed), !uncertain);
    const next = { id: 10, worktree_id: 8, orchestrator: { taskId: "task" } };
    assert.deepEqual(taskRecoveryTarget(failed, "studio", "/p", next), uncertain ? undefined : { sessionId: 10, worktreeId: 8 });
  }
});

test("a task dispatch checkpoint keeps the receipt key and hides the send target from older clients", async () => {
  for (const redirected of [false, true]) {
    const storage = disk();
    const options = {
      storage,
      available: () => true,
      isTaskChat,
      deliver: async (item, update) => {
        await update({ phase: "dispatching" });
        throw lost();
      },
    };
    const box = createOutbox(options);
    await box.enqueue(input("reply", { redirected, taskId: "task", conversation: "chat:9", request: { ...input("reply").request, sessionId: 9 } }));
    await box.flush();
    const [checkpoint] = storage.saved().items;
    assert.equal(checkpoint.id, "reply");
    assert.equal(checkpoint.sessionId, 9);
    assert.equal(checkpoint.conversation, "chat:9");
    assert.equal(checkpoint.request.sessionId, -1);
    assert.equal(checkpoint.status, "failed");
    assert.equal(canCancelOutbox(checkpoint), false);
    const restored = createOutbox({ ...options, isTaskChat: async () => false });
    await restored.flush();
    const [blocked] = restored.getSnapshot().items;
    assert.equal(blocked.request.sessionId, 9);
    assert.equal(blocked.request.expectedTaskId, "task");
    assert.equal(blocked.status, "failed");
    assert.equal(canCancelOutbox(blocked), false);
    assert.equal(storage.saved().items[0].request.sessionId, -1);
    const reopened = createOutbox(options);
    await reopened.ready;
    assert.equal(reopened.getSnapshot().items[0].status, "failed");
  }
});

test("ordinary failures and uncertain redirected deliveries still hold later replies", async () => {
  const attempts = [];
  const box = createOutbox({
    isTaskChat,
    storage: disk(),
    available: () => true,
    deliver: async (item, update) => {
      attempts.push(item.id);
      if (item.id !== "old") return { sessionId: item.request.sessionId };
      if (item.request.sessionId === 4) throw new Error("Archived");
      await update({ phase: "dispatching" });
      throw new Error("Unable to confirm delivery");
    },
  });
  await box.enqueue(input("old", { taskId: "task" }));
  await box.enqueue(input("original"));
  await box.flush();
  await box.flush();
  assert.deepEqual(attempts, ["old"]);
  await box.recover("old", { sessionId: 9, worktreeId: 8 });
  await box.enqueue(input("later", { conversation: "chat:9", request: { ...input("later").request, sessionId: 9 } }));
  await box.flush();
  const failed = box.getSnapshot().items.find((item) => item.id === "old");
  assert.equal(failed.status, "failed");
  assert.equal(canCancelOutbox(failed), false);
  assert.equal(attempts.includes("original"), true);
  assert.equal(attempts.includes("later"), false);
});

test("a task redirect checks the executing computer before moving a reply and again before dispatch", async () => {
  const storage = disk();
  let current = 4;
  let online = true;
  const sent = [];
  const options = {
    storage,
    available: () => online,
    isTaskChat: async (item, sessionId, taskId) => {
      assert.equal(item.computerId, "studio");
      assert.equal(item.owner, "studio|/p");
      assert.equal(taskId, "task");
      return current === sessionId;
    },
    deliver: async (item, update) => {
      if (item.request.sessionId === 4) throw new Error("Missing attachment");
      await update({ phase: "dispatching" });
      sent.push(item.request.sessionId);
      return { sessionId: item.request.sessionId };
    },
  };
  const box = createOutbox(options);
  await box.enqueue(input("reply", { owner: "studio|/p", taskId: "task" }));
  await box.flush();
  const target = { sessionId: 9, worktreeId: 8 };
  await assert.rejects(box.recover("reply", target), /current Chat/);
  assert.equal(storage.saved().items[0].request.sessionId, 4);
  current = 9;
  online = false;
  await box.recover("reply", target);
  assert.equal(storage.saved().items[0].request.sessionId, 9);
  current = 10;
  online = true;
  const restored = createOutbox(options);
  await restored.flush();
  assert.deepEqual(sent, []);
  const [failed] = restored.getSnapshot().items;
  assert.equal(failed.phase, "ready");
  assert.equal(failed.status, "failed");
  await restored.recover("reply", { ...target, sessionId: 10 });
  assert.deepEqual(sent, [10]);
});

test("the host can reject a task removed after preflight without losing the reply", async () => {
  const box = createOutbox({
    storage: disk(),
    available: () => true,
    isTaskChat,
    deliver: async (item, update) => {
      if (item.request.sessionId === 4) throw new Error("Archived");
      await update({ phase: "dispatching" });
      assert.equal(item.request.expectedTaskId, "task");
      throw new Error("This Chat is no longer the current Chat for this task.");
    },
  });
  await box.enqueue(input("reply", { taskId: "task" }));
  await box.flush();
  await box.recover("reply", { sessionId: 9, worktreeId: 8 });
  const [failed] = box.getSnapshot().items;
  assert.equal(failed.status, "failed");
  assert.equal(failed.phase, "ready");
  assert.match(failed.error, /current Chat/);
});

test("cancelling during a task lookup prevents recovery from restoring the reply", async () => {
  const storage = disk();
  const checking = Promise.withResolvers();
  const snapshot = Promise.withResolvers();
  const box = createOutbox({
    storage,
    available: () => true,
    isTaskChat: () => {
      checking.resolve();
      return snapshot.promise;
    },
    deliver: async () => {
      throw new Error("Archived");
    },
  });
  await box.enqueue(input("reply", { taskId: "task" }));
  await box.flush();
  const redirect = box.recover("reply", { sessionId: 9, worktreeId: 8 });
  await checking.promise;
  await box.remove("reply");
  snapshot.resolve(true);
  await assert.rejects(redirect, /message changed/);
  assert.deepEqual(storage.saved().items, []);
});

test("a failed task reply survives restart and only moves to its replacement Chat on explicit recovery", async () => {
  const storage = disk();
  const delivered = [];
  const options = {
    isTaskChat,
    storage,
    available: () => true,
    deliver: async (item) => {
      delivered.push(item);
      if (item.request.sessionId === 4) throw new Error("Archived");
      return { sessionId: item.request.sessionId };
    },
  };
  const chat = { id: 4, worktree_id: 3, orchestrator: { taskId: "task" } };
  const next = { ...chat, id: 9, worktree_id: 8 };
  const attachments = [{ name: "proof.txt", base64: "YWJj" }];
  const box = createOutbox(options);
  await box.enqueue(input("reply", { ...queuedChat("studio", "/p", chat, "reply"), attachments }));
  await box.flush();
  const restored = createOutbox(options);
  await restored.flush();
  const [item] = restored.getSnapshot().items;
  assert.equal(item.status, "failed");
  assert.equal(item.request.sessionId, 4);
  assert.equal(delivered.length, 1);
  for (const other of [chat, { ...next, archived: true }, { ...next, readOnlyReason: "Closed" }, { ...next, orchestrator: { taskId: "other" } }])
    assert.equal(taskRecoveryTarget(item, "studio", "/p", other), undefined);
  assert.equal(taskRecoveryTarget(item, "laptop", "/p", next), undefined);
  assert.equal(taskRecoveryTarget(item, "studio", "/other", next), undefined);
  assert.equal(taskRecoveryTarget({ ...item, phase: "dispatching" }, "studio", "/p", next), undefined);
  assert.equal(taskRecoveryTarget({ ...item, taskId: undefined }, "studio", "/p", next), undefined);
  const target = taskRecoveryTarget(item, "studio", "/p", next);
  assert.deepEqual(target, { sessionId: 9, worktreeId: 8 });
  assert.equal(delivered.length, 1);
  await restored.recover(item.id, target);
  assert.equal(delivered.length, 2);
  assert.equal(delivered[1].id, item.id);
  assert.equal(delivered[1].request.sessionId, 9);
  assert.equal(delivered[1].request.body, "reply");
  assert.deepEqual(delivered[1].attachments, attachments);
});

test("a live send the computer never received moves to the outbox, keeping its id and uploaded attachments", async () => {
  const storage = disk();
  let online = false;
  const delivered = [];
  const box = createOutbox({
    storage,
    available: () => online,
    deliver: async (item) => {
      delivered.push(item);
      return { sessionId: 4 };
    },
  });
  const request = {
    projectPath: "/p",
    clientMessageId: "m1",
    sessionId: 4,
    worktreeId: 2,
    body: "hi",
    images: [{ id: "i", name: "a.png", path: "/up/a.png" }],
    files: [],
    prompt: "hi",
  };
  const chat = { id: 4, orchestrator: { taskId: "task" } };
  const item = unsentOutboxItem({ computerId: "studio", computerName: "", request, chat });
  assert.equal(unsentOutboxItem({ computerId: "studio", request, chat: { ...chat, id: 5 } }).taskId, undefined);
  assert.deepEqual(
    { id: item.id, computerName: item.computerName, owner: item.owner, conversation: item.conversation, attachments: item.attachments },
    { id: "m1", computerName: "Computer", owner: "/p", conversation: "chat:4", attachments: [] },
  );
  assert.equal(unsentOutboxItem({ computerId: "studio", request: { ...request, clientMessageId: "m2", sessionId: null } }).conversation, "m2");
  assert.equal(await box.queueUnsent(lost(), item), false, "a send that may have run stays with the caller");
  assert.equal(await box.queueUnsent(new Error("That chat is no longer in the project."), item), false);
  assert.equal(await box.queueUnsent(Object.assign(new Error("busy"), { status: 429 }), null), false);
  assert.equal(box.getSnapshot().items.length, 0);
  assert.equal(await box.queueUnsent(new Error("studio is offline. Your command was not sent."), item), true);
  assert.equal(storage.saved().items[0].taskId, "task");
  assert.deepEqual(
    storage.saved().items.map((saved) => [saved.id, saved.status, saved.request.images[0].path]),
    [["m1", "failed", "/up/a.png"]],
  );
  assert.equal(box.getSnapshot().items[0].request.expectedTaskId, "task");
  online = true;
  await box.flush();
  assert.deepEqual(
    delivered.map((sent) => sent.id),
    ["m1"],
  );
});
