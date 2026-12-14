import { test } from "node:test";
import assert from "node:assert/strict";
import { createGlassesPtt, REPEAT_MS, type GlassesPttPhase, type GlassesPttSteps } from "./glasses-ptt.ts";

const settle = () => new Promise((resolve) => setImmediate(resolve));

function harness(patch: Partial<GlassesPttSteps> = {}) {
  let clock = 1_000;
  let ready = true;
  let speaking = false;
  const calls: string[] = [];
  const phases: GlassesPttPhase[] = [];
  const errors: string[] = [];
  const steps: GlassesPttSteps = {
    now: () => clock,
    ready: () => ready,
    speaking: () => speaking,
    chime: async (kind) => {
      calls.push(`chime:${kind}`);
    },
    prompt: async () => {
      calls.push("prompt");
    },
    openMic: async () => {
      calls.push("mic:open");
    },
    closeMic: async () => {
      calls.push("mic:close");
    },
    heardSoFar: () => new Float32Array([0.5]),
    finish: async (audio) => {
      calls.push(`finish:${audio.length}`);
    },
    onPhase: (phase) => phases.push(phase),
    onError: (message) => errors.push(message),
    ...patch,
  };
  const ptt = createGlassesPtt(steps);
  return {
    ptt,
    calls,
    phases,
    errors,
    later: (ms: number) => (clock += ms),
    setReady: (value: boolean) => (ready = value),
    setSpeaking: (value: boolean) => (speaking = value),
  };
}

test("a temple tap chimes, says the listening prompt, then opens the microphone", async () => {
  const { ptt, calls, phases } = harness();
  ptt.press();
  await settle();
  assert.deepEqual(calls, ["chime:start", "prompt", "mic:open"]);
  assert.deepEqual(phases, ["opening", "listening"]);
  assert.equal(ptt.phase, "listening");
});

test("one tap delivered several times opens one microphone", async () => {
  const { ptt, calls, later } = harness();
  ptt.press();
  ptt.press();
  later(REPEAT_MS - 1);
  ptt.press();
  await settle();
  assert.deepEqual(calls, ["chime:start", "prompt", "mic:open"]);
});

test("a tap while the prompt is still playing is ignored", async () => {
  let release!: () => void;
  const { ptt, calls, later } = harness({
    prompt: () => {
      calls.push("prompt");
      return new Promise<void>((resolve) => (release = resolve));
    },
  });
  ptt.press();
  await settle();
  later(REPEAT_MS);
  ptt.press();
  release();
  await settle();
  assert.deepEqual(calls, ["chime:start", "prompt", "mic:open"]);
});

test("a second tap ends the turn with what was heard and goes back to idle", async () => {
  const { ptt, calls, phases, later } = harness();
  ptt.press();
  await settle();
  later(REPEAT_MS);
  ptt.press();
  await settle();
  assert.deepEqual(calls, ["chime:start", "prompt", "mic:open", "mic:close", "chime:end", "finish:1"]);
  assert.deepEqual(phases, ["opening", "listening", "ending", "idle"]);
});

test("silence ends the turn once even if a tap lands at the same time", async () => {
  const { ptt, calls, later } = harness();
  ptt.press();
  await settle();
  void ptt.end(new Float32Array(3));
  later(REPEAT_MS);
  ptt.press();
  await settle();
  assert.deepEqual(calls.slice(3), ["mic:close", "chime:end", "finish:3"]);
});

test("taps do nothing until the session is ready or while Milagre is talking", async () => {
  const { ptt, calls, later, setReady, setSpeaking } = harness();
  setReady(false);
  ptt.press();
  later(REPEAT_MS);
  setReady(true);
  setSpeaking(true);
  ptt.press();
  await settle();
  assert.deepEqual(calls, []);
  assert.equal(ptt.phase, "idle");
});

test("the chime and prompt failing still open the microphone", async () => {
  const { ptt, calls } = harness({
    chime: async () => {
      throw new Error("no audio");
    },
    prompt: async () => {
      throw new Error("no computer");
    },
  });
  ptt.press();
  await settle();
  assert.deepEqual(calls, ["mic:open"]);
  assert.equal(ptt.phase, "listening");
});

test("a microphone that won't open reports why and lets the next tap try again", async () => {
  let attempts = 0;
  const { ptt, errors, later } = harness({
    openMic: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("The microphone is in use.");
    },
  });
  ptt.press();
  await settle();
  assert.deepEqual(errors, ["The microphone is in use."]);
  assert.equal(ptt.phase, "idle");
  later(REPEAT_MS);
  ptt.press();
  await settle();
  assert.equal(ptt.phase, "listening");
});

test("ending the session mid-prompt never opens the microphone", async () => {
  let release!: () => void;
  const { ptt, calls } = harness({
    prompt: () => new Promise<void>((resolve) => (release = resolve)),
  });
  ptt.press();
  await settle();
  ptt.reset();
  release();
  await settle();
  assert.equal(ptt.phase, "idle");
  assert.deepEqual(calls, ["chime:start", "mic:close"]);
});
