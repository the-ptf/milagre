import assert from "node:assert/strict";
import test, { mock } from "node:test";
import type { BabysitSettings } from "./babysit.mjs";
import { createDebouncedSave } from "./babysit-autosave.ts";

const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

test("debounced save fires once after 500 ms, and flush saves at once", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const saves: Partial<BabysitSettings>[] = [];
    const states: string[] = [];
    const saver = createDebouncedSave(
      async (patch) => void saves.push(patch),
      undefined,
      (state) => states.push(state),
    );
    saver.edit({ instructions: "R" });
    mock.timers.tick(300);
    saver.edit({ instructions: "Run" });
    mock.timers.tick(499);
    await settle();
    assert.deepEqual(saves, [], "nothing saves while typing continues");
    mock.timers.tick(1);
    await settle();
    assert.deepEqual(saves, [{ instructions: "Run" }]);
    assert.equal(saver.state, "saved");
    assert.deepEqual(states, ["saving", "saved"]);
    saver.edit({ instructions: "Run bun check" });
    await saver.flush();
    assert.deepEqual(saves.at(-1), { instructions: "Run bun check" });
    mock.timers.tick(1000);
    await settle();
    assert.equal(saves.length, 2, "the timer the flush replaced saves nothing more");
    await saver.flush();
    assert.equal(saves.length, 2, "a flush with nothing pending saves nothing");
  } finally {
    mock.timers.reset();
  }
});

test("failed save reports error state", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const states: string[] = [];
    const saver = createDebouncedSave(
      async () => {
        throw new Error("Daemon is not running");
      },
      500,
      (state) => states.push(state),
    );
    saver.edit({ instructions: "Never force-push." });
    mock.timers.tick(500);
    await settle();
    assert.equal(saver.state, "error");
    assert.deepEqual(states, ["saving", "error"]);
  } finally {
    mock.timers.reset();
  }
});

test("an overlapping flush reports saved only when both have landed, and a failure as error", async () => {
  const answers: { ok: () => void; fail: () => void }[] = [];
  const states: string[] = [];
  const saver = createDebouncedSave(
    () => new Promise<void>((ok, fail) => answers.push({ ok, fail: () => fail(new Error("no")) })),
    500,
    (state) => states.push(state),
  );
  saver.edit({ instructions: "Run" });
  const first = saver.flush();
  saver.edit({ instructions: "Run bun check" });
  const second = saver.flush();
  answers[0]!.ok();
  await first;
  assert.equal(saver.state, "saving", "the first answer does not mark the newer text saved");
  answers[1]!.ok();
  await second;
  assert.equal(saver.state, "saved");
  assert.deepEqual(states, ["saving", "saving", "saved"]);
  saver.edit({ instructions: "x" });
  const third = saver.flush();
  answers[2]!.fail();
  await third;
  assert.equal(saver.state, "error");
});

test("cancel drops typed text and a save already on its way no longer marks the field", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const answers: (() => void)[] = [];
    const saves: Partial<BabysitSettings>[] = [];
    const states: string[] = [];
    const saver = createDebouncedSave(
      (patch) => {
        saves.push(patch);
        return new Promise<void>((resolve) => answers.push(resolve));
      },
      500,
      (state) => states.push(state),
    );
    saver.edit({ instructions: "Run" });
    const first = saver.flush();
    saver.edit({ instructions: "Run bun" });
    saver.cancel();
    mock.timers.tick(1000);
    await settle();
    assert.deepEqual(saves, [{ instructions: "Run" }], "the text typed after it is dropped");
    answers[0]!();
    await first;
    assert.deepEqual(states, ["saving"], "the answer from before Reset marks nothing");
    // A later edit saves and marks as usual.
    saver.edit({ instructions: "Never force-push." });
    const next = saver.flush();
    answers[1]!();
    await next;
    assert.equal(saver.state, "saved");
  } finally {
    mock.timers.reset();
  }
});
