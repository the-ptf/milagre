import { test } from "node:test";
import assert from "node:assert/strict";
import { chatConnection, RECONNECTING } from "./chat-connection.ts";

test("a restored Chat whose computer hasn't answered yet queues messages but is never called offline", () => {
  assert.deepEqual(chatConnection(RECONNECTING, "checking"), { offline: true, offlineShown: false, trayOffline: "checking" });
  assert.deepEqual(chatConnection(RECONNECTING, undefined), { offline: true, offlineShown: false, trayOffline: "checking" });
});

test("an online computer can send during a cached open, but a real read failure still queues", () => {
  assert.deepEqual(chatConnection(RECONNECTING, "online"), { offline: false, offlineShown: false, trayOffline: false });
  assert.deepEqual(chatConnection("Connection lost", "online"), { offline: true, offlineShown: true, trayOffline: true });
});

test("a failed read or a computer known to be offline is shown as offline", () => {
  assert.deepEqual(chatConnection("Connection lost", "checking"), { offline: true, offlineShown: true, trayOffline: true });
  assert.deepEqual(chatConnection(RECONNECTING, "offline"), { offline: true, offlineShown: true, trayOffline: true });
  assert.deepEqual(chatConnection("", "offline"), { offline: true, offlineShown: true, trayOffline: true });
  assert.deepEqual(chatConnection("", "online"), { offline: false, offlineShown: false, trayOffline: false });
});
