import assert from "node:assert/strict";
import test from "node:test";
import { BABYSIT_DEFAULTS, type BabysitSettings } from "@milagre/shared/babysit";
import type { MilagreBridge } from "../electron.d.ts";

(globalThis as { window?: unknown }).window = { milagre: {} };
const { babysitSettingsStore } = await import("./babysit-settings.ts");

const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

/** A host whose saves answer only when the test says, merging like babysit-settings.cjs. */
function host() {
  let stored: BabysitSettings = { ...BABYSIT_DEFAULTS, wake: [...BABYSIT_DEFAULTS.wake] };
  const answers: Array<{ ok: () => void; fail: (message: string) => void }> = [];
  const fake = {
    readBabysitSettings: async () => stored,
    saveBabysitSettings: (patch: Partial<BabysitSettings>) =>
      new Promise<BabysitSettings>((resolve, reject) =>
        answers.push({
          ok: () => {
            stored = { ...stored, ...patch };
            resolve(stored);
          },
          fail: (message) => reject(new Error(message)),
        }),
      ),
    onBabysitSettings: () => () => {},
  } as unknown as MilagreBridge;
  return { fake, answers };
}

test("overlapping saves keep the newer optimistic change", async () => {
  const { fake, answers } = host();
  const store = babysitSettingsStore(fake);
  const stop = store.subscribe(() => {});
  await settle();
  const enable = store.save({ enabled: true });
  const wake = store.save((current) => ({ wake: [...current.wake, "behind"] }));
  assert.deepEqual(store.snapshot().settings?.wake, ["comments", "checks", "conflicts", "behind"]);
  answers[0].ok();
  await enable;
  assert.equal(store.snapshot().settings?.enabled, true);
  assert.deepEqual(store.snapshot().settings?.wake, ["comments", "checks", "conflicts", "behind"], "the first answer does not undo the second change");
  // A change made now builds on both, not on the first answer alone.
  const days = store.save((current) => ({ stopAfterDays: { ...current.stopAfterDays, days: 14 } }));
  answers[1].ok();
  answers[2].ok();
  await Promise.all([wake, days]);
  assert.deepEqual(
    { enabled: store.snapshot().settings?.enabled, wake: store.snapshot().settings?.wake, days: store.snapshot().settings?.stopAfterDays },
    { enabled: true, wake: ["comments", "checks", "conflicts", "behind"], days: { on: true, days: 14 } },
  );
  stop();
});

test("a failed save goes back and keeps the changes still on their way", async () => {
  const { fake, answers } = host();
  const store = babysitSettingsStore(fake);
  const stop = store.subscribe(() => {});
  await settle();
  const enable = store.save({ enabled: true });
  const level = store.save({ level: 5 });
  answers[0].fail("Daemon is not running");
  await assert.rejects(enable, /Daemon is not running/);
  assert.equal(store.snapshot().settings?.enabled, false, "the failed change goes back");
  assert.equal(store.snapshot().settings?.level, 5, "the change still on its way stays");
  assert.equal(store.snapshot().error, "Daemon is not running");
  answers[1].ok();
  await level;
  assert.equal(store.snapshot().settings?.level, 5);
  stop();
});
