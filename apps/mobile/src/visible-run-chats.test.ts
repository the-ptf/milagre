import { test } from "node:test";
import assert from "node:assert/strict";
import type { Client } from "./client.ts";
import { registerVisibleRunChat, visibleRunChats, watchVisibleRunChats } from "./visible-run-chats.ts";

const client = () => ({ url: "same-computer" }) as Client;
test("registrations count two panes of one Chat and isolate clients and Projects", () => {
  const a = client(),
    b = client();
  let changes = 0;
  const unwatch = watchVisibleRunChats(a, "/p", () => changes++);
  assert.deepEqual(visibleRunChats(a, "/p"), [], "with no detail reader on screen the Project's runs come as summaries only");
  const first = registerVisibleRunChat(a, "/p", 3);
  const second = registerVisibleRunChat(a, "/p", 3);
  const other = registerVisibleRunChat(a, "/p", 1);
  const otherClient = registerVisibleRunChat(b, "/p", 5);
  const otherProject = registerVisibleRunChat(a, "/q", 6);
  assert.deepEqual(visibleRunChats(a, "/p"), [1, 3]);
  assert.deepEqual(visibleRunChats(b, "/p"), [5]);
  assert.deepEqual(visibleRunChats(a, "/q"), [6]);
  assert.equal(changes, 2);
  first();
  first();
  assert.deepEqual(visibleRunChats(a, "/p"), [1, 3]);
  assert.equal(changes, 2);
  second();
  assert.deepEqual(visibleRunChats(a, "/p"), [1]);
  other();
  assert.deepEqual(visibleRunChats(a, "/p"), []);
  assert.equal(changes, 4);
  unwatch();
  otherClient();
  otherProject();
});

test("a late sync subscription catches an already mounted pane and unsubscribes", () => {
  const a = client();
  const remove = registerVisibleRunChat(a, "/p", 1);
  let changes = 0;
  const stop = watchVisibleRunChats(a, "/p", () => changes++);
  assert.equal(changes, 1);
  stop();
  remove();
  assert.equal(changes, 1);
});
