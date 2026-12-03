import assert from "node:assert/strict";
import test from "node:test";
import { busyRows, groupByChat, heldBy, idleFor, idleList, idleRow, usageLine } from "./computer-items.ts";
import type { ComputerItem } from "./computer-resources.ts";

const MB = 1024 ** 2;
const item = (over: Partial<ComputerItem>): ComputerItem => ({
  id: "agent:a",
  kind: "agent",
  chatId: "p#1",
  title: "Agent",
  chatTitle: "Rate-limit new trips",
  project: "api",
  pid: 1,
  pids: [1],
  bytes: 600 * MB,
  cpu: 0,
  running: false,
  paused: false,
  idleFor: 60 * 60_000,
  idle: true,
  stoppable: true,
  ...over,
});

test("how long an item has been quiet reads in minutes, hours or days", () => {
  assert.deepEqual([idleFor(30 * 60_000), idleFor(3 * 3_600_000), idleFor(49 * 3_600_000)], ["30 min", "3 h", "2 days"]);
});

test("an idle row says whose it is and why it can go; a server of an archived Chat says so", () => {
  assert.deepEqual(idleRow(item({})), {
    id: "agent:a",
    icon: "agent",
    title: "Rate-limit new trips",
    detail: "Assistant · unused for 1 h",
    bytes: 600 * MB,
  });
  const server = idleRow(item({ id: "server:x", kind: "server", detail: "vite", port: 5173, orphan: true, chatTitle: undefined }));
  assert.equal(server.title, "Preview site (:5173)");
  assert.equal(server.detail, "Preview · its Chat was closed");
});

test("what is in use is listed busiest first, with what can be done to each", () => {
  const rows = busyRows([
    item({ id: "idle", idle: true }),
    item({ id: "turn", idle: false, running: true, cpu: 50, stoppable: false }),
    item({ id: "server:3000", kind: "server", idle: false, cpu: 88.4, port: 3000 }),
    item({ id: "term", kind: "terminal", idle: false, paused: true, cpu: 70 }),
    item({ id: "app", kind: "app", idle: false }),
  ]);
  assert.deepEqual(
    rows.map((row) => [row.id, row.cpu, row.pausable, row.closable]),
    [
      ["server:3000", 88, true, true],
      ["turn", 50, false, false],
      ["term", 0, true, true],
    ],
  );
  assert.equal(rows[0].detail, "Preview · processor 88%");
  assert.equal(rows[1].detail, "Assistant · working now");
  assert.equal(rows[2].detail, "Terminal · paused");
});

test("only idle items are offered, and what is selected adds up", () => {
  const items = [item({}), item({ id: "b", idle: false }), item({ id: "c", bytes: 400 * MB })];
  assert.deepEqual(
    idleList(items).map((i) => i.id),
    ["agent:a", "c"],
  );
  assert.equal(heldBy(items, new Set(["c"])), 400 * MB);
});

test("Chats are grouped largest first, an archived Chat's items go to No Chat, and Milagre is left out", () => {
  const { chats, orphans } = groupByChat([
    item({ id: "1", bytes: 100 * MB }),
    item({ id: "2", chatId: "p#2", bytes: 900 * MB, running: true }),
    item({ id: "3", orphan: true, chatId: "p#9" }),
    item({ id: "app", kind: "app", chatId: null }),
  ]);
  assert.deepEqual(
    chats.map((c) => c.chatId),
    ["p#2", "p#1"],
  );
  assert.equal(chats[0].running, true);
  assert.deepEqual(
    orphans.map((o) => o.id),
    ["3"],
  );
});

test("the usage line is percent in use, amounts and CPU", () => {
  assert.deepEqual(usageLine({ memory: { total: 16 * 1024 ** 3, available: 4 * 1024 ** 3, milagre: null }, cpu: 0.714 }), {
    percent: 75,
    used: "12 GB of 16 GB",
    cpu: 71,
  });
});
