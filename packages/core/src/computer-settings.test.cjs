const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createComputerSettings } = require("./computer-settings.cjs");
const { COMPUTER_DEFAULTS, memoryPercent, normalizeComputerSettings } = require("@milagre/shared/computer-settings");

test("thresholds stay 5 apart, automation is off until asked for, and a broken file falls back to the defaults", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "computer-settings-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "computer-settings.json");
  const events = [];
  const settings = createComputerSettings({ file, emit: (...event) => events.push(event) });
  assert.deepEqual(settings.read(), COMPUTER_DEFAULTS);
  assert.equal(settings.read().autoClean, false);
  assert.deepEqual([settings.save({ warn: 88 }).warn, settings.read().cleanup], [88, 93]);
  assert.equal(settings.save({ cleanup: 80 }).cleanup, 93, "Clean up can't sit under Warn + 5");
  assert.equal(settings.save({ warn: 10 }).warn, 50);
  assert.equal(settings.save({ toolbar: "minimal", idleMinutes: 60 }).toolbar, "minimal");
  assert.equal(settings.save({ toolbar: "huge", idleMinutes: 0 }).idleMinutes, 30);
  assert.equal(settings.save({ idleMinutes: 7 }).idleMinutes, 7, "a test or a hand-edited file may ask for a short wait");
  assert.deepEqual(events.at(-1), ["computer:settings", settings.read()]);
  assert.throws(() => settings.save(null), /must be an object/);
  fs.writeFileSync(file, "broken JSON");
  assert.deepEqual(settings.read(), COMPUTER_DEFAULTS);
});

test("the disk floor is a multiple of 5 between 5 and 100 and the disk options start off", () => {
  assert.deepEqual(
    [
      normalizeComputerSettings({ diskFloor: 27 }).diskFloor,
      normalizeComputerSettings({ diskFloor: 1 }).diskFloor,
      normalizeComputerSettings({ diskFloor: 400 }).diskFloor,
    ],
    [25, 5, 100],
  );
  assert.deepEqual([COMPUTER_DEFAULTS.diskAuto, COMPUTER_DEFAULTS.notifyDisk, COMPUTER_DEFAULTS.diskFloor], [false, false, 25]);
});

test("memory in use is the share not available", () => {
  assert.equal(memoryPercent({ total: 16, available: 4 }), 75);
  assert.equal(memoryPercent({ total: 0, available: 0 }), null);
  assert.deepEqual(normalizeComputerSettings({ protectedPaths: ["~/a", 3, ""] }).protectedPaths, ["~/a"]);
});

test("the automatic pause starts off, at 85, and its limit is a multiple of 5 between 50 and 95", () => {
  assert.deepEqual([COMPUTER_DEFAULTS.autoPause, COMPUTER_DEFAULTS.pauseCpu], [false, 85]);
  assert.deepEqual(
    [20, 87, 99, "x"].map((pauseCpu) => normalizeComputerSettings({ pauseCpu }).pauseCpu),
    [50, 85, 95, 85],
  );
  assert.deepEqual(
    ["stop", "pause", "kill", undefined].map((pauseAction) => normalizeComputerSettings({ pauseAction }).pauseAction),
    ["stop", "pause", "pause", "pause"],
  );
});

test("Computers is a Church beta: off until turned on, and only a real true turns it on", () => {
  assert.equal(COMPUTER_DEFAULTS.enabled, false);
  assert.deepEqual(
    [true, false, "yes", undefined].map((enabled) => normalizeComputerSettings({ enabled }).enabled),
    [true, false, false, false],
  );
});
