const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createQuitHandler } = require("./quit.cjs");
test("quit failure stays visible, keeps the app open, and a second attempt can save", async () => {
  let fail = true,
    prepared = 0,
    exited = 0;
  const errors = [];
  const attempt = createQuitHandler({
    prepare: async () => {
      prepared++;
      if (fail) throw new Error("disk full");
    },
    quit: () => exited++,
    failed: (error) => errors.push(error.message),
  });
  await Promise.all([attempt(), attempt()]);
  assert.equal(prepared, 1);
  assert.equal(exited, 0);
  assert.deepEqual(errors, ["disk full"]);
  fail = false;
  await attempt();
  assert.equal(prepared, 2);
  assert.equal(exited, 1);
});

test("normal quit and installer shutdown both wait for update dispatch and refuse new batches", async () => {
  const { EventEmitter } = require("node:events");
  const { registerQuitFlow } = require("./quit-flow.cjs");
  for (const installing of [true, false]) {
    const ipcMain = Object.assign(new EventEmitter(), { handle() {} });
    const calls = [];
    const sender = new EventEmitter();
    const hold = (value) => {
      const event = { sender };
      ipcMain.emit("update:hold-quit", event, value);
      return event.returnValue;
    };
    const flow = registerQuitFlow({
      app: new EventEmitter(),
      ipcMain,
      createQuitHandler,
      runtime: { close: async (options) => calls.push(options?.stopHost ? "stop" : "close") },
      notifier: { closeAll() {} },
      floating: { dispose() {} },
      computersLane: () => ({ close: () => calls.push("lane") }),
      setQuitting() {},
    });
    assert.ok(hold(true));
    const quitting = installing ? flow.stopForUpdate() : flow.prepareQuit();
    assert.equal(hold(true), false);
    await Promise.resolve();
    assert.deepEqual(calls, []);
    if (installing) hold(false);
    else sender.emit("destroyed");
    await quitting;
    assert.deepEqual(calls, installing ? ["stop"] : ["close", "lane"]);
  }
});
