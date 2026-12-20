import { test } from "node:test";
import assert from "node:assert/strict";
import { allowDetail, allowQuestion } from "./pending-devices.ts";
import { thisComputer } from "./shortcut-hints.ts";

test("the prompt names the computer that asks, or says a computer when it sent no name", () => {
  assert.equal(allowQuestion({ name: "studio" }), `studio wants to drive ${thisComputer}'s chats`);
  assert.equal(allowQuestion({ name: null }), `A computer wants to drive ${thisComputer}'s chats`);
});

test("a phone asks to pair, and the detail names the code both screens show", () => {
  assert.equal(allowQuestion({ name: "Pocket", kind: "phone" }), `Pocket wants to pair with ${thisComputer}`);
  assert.equal(allowQuestion({ name: null, kind: "phone" }), `A phone wants to pair with ${thisComputer}`);
  assert.match(allowDetail({ kind: "phone", code: "042917" }), /^Allow it only if it shows 042 917\. It can read and reply/);
  assert.match(allowDetail({ kind: "computer", code: null }), /^It can do anything this window can/);
});
