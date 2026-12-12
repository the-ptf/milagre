import assert from "node:assert/strict";
import test from "node:test";
import { deliverOutbox } from "@milagre/shared/outbox-delivery";
import type { OutboxItem } from "@milagre/shared/outbox";
import { phoneOutboxTransport } from "./outbox-transport.ts";

const queued = (owner = "/p"): OutboxItem => ({
  id: "stable-id",
  computerId: "studio",
  computerName: "Studio",
  owner,
  conversation: "chat:4",
  status: "queued",
  phase: "ready",
  createdAt: 0,
  error: "",
  attachments: [],
  request: {
    projectPath: owner,
    sessionId: 4,
    worktreeId: 2,
    body: "hello",
    images: [],
    files: [],
    prompt: "hello",
    provider: "claude",
    model: "opus",
    permissionMode: "ask",
  },
});

function fakeClient({
  receipt = null as { sessionId: number } | null,
  lists = (): unknown => ({ "/p": { project: { state: { sessions: { 4: {} } } } } }),
} = {}) {
  const calls: unknown[][] = [];
  const client = {
    open: async (owner: string) => {
      calls.push(["snapshot", owner]);
      return { project: { state: { sessions: { 4: {} } } } };
    },
    chatLists: async (paths: string[]) => {
      calls.push(["chat-lists", ...paths]);
      return lists();
    },
    call: async (method: string, args: unknown[] = []) => {
      calls.push([method, ...args]);
      if (method === "chat:send-status") return receipt;
      return { sessionId: 4 };
    },
    upload: async () => ({ path: "/uploads/x" }),
  };
  return { calls, client: client as unknown as Parameters<typeof phoneOutboxTransport>[0] };
}

const deliver = (item: OutboxItem, client: Parameters<typeof phoneOutboxTransport>[0]) =>
  deliverOutbox(item, async (patch) => ({ ...item, ...patch }), phoneOutboxTransport(client, item, "phone"));

test("a queued message reaches a Project without loading its whole snapshot", async () => {
  const { calls, client } = fakeClient();
  assert.deepEqual(await deliver(queued(), client), { sessionId: 4, worktreeId: 2 });
  assert.deepEqual(
    calls.map((call) => call[0]),
    ["project:open", "chat:send-status", "chat-lists", "chat:send"],
  );
  const sent = calls.at(-1)![1] as { sentFrom: string; clientMessageId: string };
  assert.equal(sent.clientMessageId, "stable-id");
  assert.equal(sent.sentFrom, "phone");
});

test("a message the computer already saved completes after the receipt, without reading the Project's Chats", async () => {
  const { calls, client } = fakeClient({ receipt: { sessionId: 4 } });
  assert.deepEqual(await deliver(queued(), client), { sessionId: 4 });
  assert.deepEqual(
    calls.map((call) => call[0]),
    ["project:open", "chat:send-status"],
  );
});

test("a Chat the chat list shows archived, or a list that failed, never receives the message", async () => {
  const archived = fakeClient({ lists: () => ({ "/p": { project: { state: { sessions: { 4: { archived: true } } } } } }) });
  await assert.rejects(deliver(queued(), archived.client), /archived/);
  assert.ok(!archived.calls.some((call) => call[0] === "chat:send"));
  const failed = fakeClient({ lists: () => ({ "/p": { error: "Open this project in Milagre first." } }) });
  await assert.rejects(deliver(queued(), failed.client), /Open this project/);
  assert.ok(!failed.calls.some((call) => call[0] === "chat:send"));
});

test("a computer without chat lists, and a Link, are read from the whole snapshot once", async () => {
  const older = fakeClient({
    lists: () => {
      throw Object.assign(new Error("Not found"), { code: "unsupported" });
    },
  });
  await deliver(queued(), older.client);
  assert.deepEqual(
    older.calls.map((call) => call[0]),
    ["project:open", "chat:send-status", "chat-lists", "snapshot", "chat:send"],
  );
  const link = fakeClient();
  const item = { ...queued("milagre-link:f1713d69-569d-405b-a0b2-19bfdf565a76"), link: { linkId: "f1713d69-569d-405b-a0b2-19bfdf565a76", operationId: "op" } };
  await deliver(item, link.client);
  assert.deepEqual(
    link.calls.map((call) => call[0]),
    ["snapshot", "chat:send-status", "link:send"],
  );
});
