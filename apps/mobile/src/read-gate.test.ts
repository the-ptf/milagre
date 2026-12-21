import { test } from "node:test";
import assert from "node:assert/strict";
import { backgroundRead, createReadGate } from "./read-gate.ts";

const rpc = (method: string, ...args: unknown[]) => backgroundRead("/rpc", { v: 1, method, args });
const settled = () => new Promise(setImmediate);

test("only reads the open Chat can be drawn without wait for it", () => {
  assert.ok(rpc("skills:list", "/p"));
  assert.notEqual(rpc("skills:list", "/p"), rpc("skills:list", "/other"));
  assert.ok(backgroundRead("/chat-lists?since=1", undefined));
  assert.equal(rpc("chat:send", {}), undefined);
  assert.equal(rpc("project:open", "/p"), undefined);
  for (const route of ["/snapshot?projectPath=p", "/runs?projectPath=p", "/chat-messages?chat=1"]) assert.equal(backgroundRead(route, undefined), undefined);
});

test("while a Chat opens, other reads wait, a repeated one is sent once, and all go when it lands or fails", async () => {
  for (const outcome of ["lands", "fails"]) {
    const gate = createReadGate();
    const sent: string[] = [];
    const send = (name: string | undefined, label: string) =>
      gate.send(name, async () => {
        sent.push(label);
        return label;
      });
    await send("skills", "before");
    let land!: () => void;
    let fail!: (error: Error) => void;
    const opened = gate.first(
      new Promise<void>((resolve, reject) => {
        land = resolve;
        fail = reject;
      }),
    );
    const held = [send("skills", "skills"), send("skills", "again"), send("models", "models")];
    await send(undefined, "message");
    assert.deepEqual(sent, ["before", "message"]);
    if (outcome === "lands") {
      land();
      await opened;
    } else {
      fail(new Error("offline"));
      await assert.rejects(opened, /offline/);
    }
    assert.deepEqual(await Promise.all(held), ["skills", "skills", "models"]);
    assert.deepEqual(sent, ["before", "message", "skills", "models"]);
    await send("skills", "after");
    assert.equal(sent.at(-1), "after");
  }
});

test("a slow open holds the other reads only for so long", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const gate = createReadGate(1500);
  void gate.first(new Promise(() => {}));
  let sent = 0;
  void gate.send("skills", async () => sent++);
  t.mock.timers.tick(1499);
  await settled();
  assert.equal(sent, 0);
  t.mock.timers.tick(1);
  await settled();
  assert.equal(sent, 1);
});

test("Chats opened while a read waits don't make it wait longer", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const gate = createReadGate(1500);
  void gate.first(new Promise(() => {}));
  let sent = 0;
  void gate.send("skills", async () => sent++);
  t.mock.timers.tick(1000);
  void gate.first(new Promise(() => {}));
  t.mock.timers.tick(500);
  await settled();
  assert.equal(sent, 1);
});
