import { test } from "node:test";
import assert from "node:assert/strict";
import type { Client } from "./client.ts";
import { showChatInView } from "./chats-in-view.ts";

const recorder = () => {
  const told: string[][] = [];
  const client = { url: "computer", call: async (_method: string, [request]: [{ focused: string[] }]) => void told.push(request.focused) } as unknown as Client;
  return { client, told };
};

test("a Chat moving from its screen to its Terminal screen stays in view, and leaves view once both close", () => {
  const { client, told } = recorder();
  const chat = showChatInView(client, "/p#1", 60_000);
  const terminal = showChatInView(client, "/p#1", 60_000);
  chat();
  chat();
  assert.deepEqual(told.at(-1), ["/p#1"], "the Terminal screen still shows the Chat, and a second stop of one screen counts once");
  const other = showChatInView(client, "/p#2", 60_000);
  terminal();
  assert.deepEqual(told.at(-1), ["/p#2"]);
  other();
  assert.deepEqual(told.at(-1), []);
});
