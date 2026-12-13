import assert from "node:assert/strict";
import test from "node:test";
import { deliverOutbox, type OutboxTransport } from "./outbox-delivery.ts";
import type { OutboxItem } from "./outbox.mjs";

const item = (): OutboxItem => ({
  id: "stable-id",
  computerId: "studio",
  computerName: "Studio",
  owner: "/p",
  conversation: "chat:4",
  status: "queued",
  phase: "ready",
  createdAt: 0,
  error: "",
  attachments: [
    { name: "photo.jpg", base64: "aW1n", imageId: "image-1" },
    { name: "notes.txt", base64: "dGV4dA==" },
    { name: "source.ts", path: "/p/source.ts" },
  ],
  request: {
    projectPath: "/p",
    sessionId: 4,
    worktreeId: 2,
    body: "check these",
    images: [],
    files: [],
    prompt: "check these",
    provider: "claude",
    model: "opus",
    permissionMode: "ask",
  },
});
function fixture() {
  const requests: unknown[] = [];
  let current = item();
  const transport: OutboxTransport = {
    open: async () => {},
    chats: async () => ({ sessions: { 4: {} } }),
    receipt: async () => null,
    create: async () => assert.fail("no Worktree creation"),
    upload: async (name, base64) => {
      requests.push([name, base64]);
      return { path: `/uploads/${name}` };
    },
    send: async (request) => {
      requests.push(request);
      return { sessionId: 4 };
    },
    sendLink: async (request) => {
      requests.push(request);
      return { sessionId: 4 };
    },
  };
  return { transport, requests, get: () => current, update: async (patch: Partial<OutboxItem>) => (current = { ...current, ...patch }) };
}
test("delivery uploads saved bytes, retains remote file references, and pins send identity/options", async () => {
  const f = fixture();
  await deliverOutbox(f.get(), f.update, f.transport);
  const request = f.requests.at(-1) as OutboxItem["request"];
  assert.deepEqual(request.images, [{ id: "image-1", name: "photo.jpg", path: "/uploads/photo.jpg" }]);
  assert.deepEqual(request.files, ["/uploads/notes.txt", "/p/source.ts"]);
  assert.equal(request.clientMessageId, "stable-id");
  assert.equal(request.sessionId, 4);
  assert.equal(request.permissionMode, "ask");
  assert.match(request.prompt, /\/uploads\/notes.txt/);
  assert.equal(f.get().phase, "dispatching");
});
test("receipt reconciliation does not upload or send again, even after the Chat was archived", async () => {
  const f = fixture();
  f.transport.receipt = async () => ({ sessionId: 4 });
  f.transport.chats = async () => ({ sessions: { 4: { archived: true } } });
  assert.deepEqual(await deliverOutbox(f.get(), f.update, f.transport), { sessionId: 4 });
  assert.deepEqual(f.requests, []);
});

test("the Project is opened before its receipt is read, and a saved receipt needs no read of its Chats", async () => {
  const f = fixture();
  const steps: string[] = [];
  let saved: { sessionId: number } | null = { sessionId: 4 };
  f.transport.open = async () => {
    steps.push("open");
  };
  f.transport.receipt = async () => {
    steps.push("receipt");
    return saved;
  };
  f.transport.chats = async () => {
    steps.push("chats");
    return { sessions: { 4: {} } };
  };
  assert.deepEqual(await deliverOutbox(f.get(), f.update, f.transport), { sessionId: 4 });
  assert.deepEqual(steps, ["open", "receipt"]);
  saved = null;
  await deliverOutbox(f.get(), f.update, f.transport);
  assert.deepEqual(steps, ["open", "receipt", "open", "receipt", "chats"]);
});
test("an archived Chat or a host without receipt support never receives an automatic send", async () => {
  const f = fixture();
  f.transport.chats = async () => ({ sessions: { 4: { archived: true } } });
  await assert.rejects(deliverOutbox(f.get(), f.update, f.transport), /archived/);
  assert.deepEqual(f.requests, []);
  f.transport.receipt = async () => {
    throw new Error("Unknown command");
  };
  await assert.rejects(deliverOutbox(f.get(), f.update, f.transport), /Unknown command/);
  assert.deepEqual(f.requests, []);
});
test("a Link retries with the same operation id and computer-owned scope", async () => {
  const f = fixture();
  await f.update({ link: { linkId: "link", operationId: "op" } });
  f.transport.send = async () => assert.fail("ordinary chat path");
  await deliverOutbox(f.get(), f.update, f.transport);
  assert.equal((f.requests.at(-1) as { operationId: string }).operationId, "op");
});

test("Worktree creation is durably bracketed before upload, and its chosen Chat is reused after an upload failure", async () => {
  const f = fixture();
  await f.update({ createWorktree: { projectPath: "/p", baseBranch: "main", prompt: "create" }, request: { ...f.get().request, sessionId: null } });
  let creates = 0;
  f.transport.create = async () => {
    assert.equal(f.get().phase, "creating");
    creates++;
    return { worktreeId: 8, project: { state: { sessions: { 9: { id: 9, worktree_id: 8 } } } } } as Awaited<ReturnType<OutboxTransport["create"]>>;
  };
  f.transport.upload = async () => {
    throw new Error("disk full");
  };
  await assert.rejects(deliverOutbox(f.get(), f.update, f.transport), /disk full/);
  assert.equal(f.get().createWorktree, undefined);
  assert.equal(f.get().request.sessionId, 9);
  f.transport.chats = async () => ({ sessions: { 9: {} } });
  f.transport.upload = async (name) => ({ path: `/uploads/${name}` });
  await deliverOutbox(f.get(), f.update, f.transport);
  assert.equal(creates, 1);
  assert.equal((f.requests.at(-1) as OutboxItem["request"]).sessionId, 9);
});

test("a saved task reply checks ownership before upload and dispatch, and binds the original task on acceptance", async () => {
  const { createOutbox } = await import("./outbox.mjs");
  for (const attachments of [[], item().attachments]) {
    const f = fixture();
    let saved: import("./outbox.mjs").OutboxData | null = null;
    let current = false;
    const open = () =>
      createOutbox({
        storage: {
          read: async () => saved,
          write: async (next) => {
            saved = structuredClone(next);
          },
        },
        available: () => true,
        isTaskChat: async (queued, id, task) => current && queued.owner === "/p" && queued.computerId === "studio" && id === 4 && task === "task",
        deliver: (queued, update, checkTask) => deliverOutbox(queued, update, f.transport, checkTask),
      });
    await open().enqueue({ ...item(), taskId: "task", attachments });
    const restored = open();
    await restored.flush();
    assert.deepEqual(f.requests, []);
    const [rejected] = restored.getSnapshot().items;
    assert.equal(rejected.phase, "ready");
    assert.equal(rejected.status, "failed");
    assert.match(rejected.error, /current Chat/);
    current = true;
    await restored.retry(rejected.id);
    const request = f.requests.at(-1) as OutboxItem["request"];
    assert.equal(request.expectedTaskId, "task");
    assert.equal(request.sessionId, 4);
    assert.equal(request.clientMessageId, rejected.id);
  }
});

test("offline message becomes Needs attention after adoption, preserves text, and rejects a read-only recovery target", async () => {
  const { createOutbox } = await import("./outbox.mjs");
  let saved: any = null;
  let online = false;
  const f = fixture();
  const box = createOutbox({
    storage: {
      read: async () => saved,
      write: async (next) => {
        saved = structuredClone(next);
      },
    },
    available: () => online,
    deliver: (item, update) => deliverOutbox(item, update, f.transport),
  });
  await box.enqueue(item());
  f.transport.chats = async () => ({ sessions: { 4: { readOnlyReason: "Adopted" }, 5: { readOnlyReason: "Released history" }, 6: {} } });
  online = true;
  await box.flush();
  assert.equal(box.getSnapshot().items[0].status, "failed");
  assert.equal(box.getSnapshot().items[0].request.body, "check these");
  assert.deepEqual(f.requests, [], "no upload or send into the original Chat");
  await box.recover("stable-id", { sessionId: 5, worktreeId: 2 });
  assert.equal(box.getSnapshot().items[0].status, "failed");
  assert.deepEqual(f.requests, [], "a read-only recovery target never receives it");
  await box.recover("stable-id", { sessionId: 6, worktreeId: 2 });
  assert.equal((f.requests.at(-1) as any).sessionId, 6);
  assert.equal((f.requests.at(-1) as any).body, "check these");
});

test("a queued Chat started from an issue keeps the prompt it was queued with for the host to replace", async () => {
  for (const issue of [{ linearIssue: { key: "ENG-12" } }, { githubIssue: { repo: "acme/web", number: 12 } }]) {
    const f = fixture();
    const queued = f.get();
    await f.update({ request: { ...queued.request, prompt: "Work on the issue", ...issue } });
    await deliverOutbox(f.get(), f.update, f.transport);
    const request = f.requests.at(-1) as OutboxItem["request"];
    assert.equal(request.prompt, "Work on the issue", JSON.stringify(issue));
  }
});
