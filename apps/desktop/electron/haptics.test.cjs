const test = require("node:test");
const assert = require("node:assert/strict");
const { loadHaptics, registerHaptics } = require("./haptics.cjs");

test("haptics load only on macOS and stay off when the module is missing", () => {
  let loads = 0;
  assert.equal(loadHaptics({ platform: "linux", load: () => (loads++, {}) }), null);
  assert.equal(loads, 0);
  assert.equal(
    loadHaptics({
      platform: "darwin",
      load: () => {
        throw new Error("Cannot find module");
      },
    }),
    null,
  );
});

test("a tap from the renderer reaches the trackpad, and is dropped without one", () => {
  const listeners = new Map();
  const ipcMain = { on: (channel, listener) => listeners.set(channel, listener) };
  let taps = 0;
  registerHaptics(ipcMain, { tap: () => taps++ });
  listeners.get("haptics:tap")();
  assert.equal(taps, 1);
  registerHaptics(ipcMain, null);
  assert.doesNotThrow(() => listeners.get("haptics:tap")());
});
