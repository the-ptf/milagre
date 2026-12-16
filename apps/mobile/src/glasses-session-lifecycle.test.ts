import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createGlassesSession,
  glassesSessionPlan,
  MICROPHONE_BLOCKED,
  steadyGlassesPlan,
  type GlassesSessionState,
  type GlassesSessionSteps,
} from "./glasses-session-lifecycle.ts";

type Vad = { id: number; released: boolean; release(): void };

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

function harness(patch: Partial<GlassesSessionSteps<Vad>> = {}) {
  const calls: string[] = [];
  const states: GlassesSessionState[] = [];
  const vads: Vad[] = [];
  const steps: GlassesSessionSteps<Vad> = {
    microphoneAllowed: async () => true,
    prepareSpeech: async () => "base",
    createVad: async () => {
      const vad: Vad = {
        id: vads.length + 1,
        released: false,
        release() {
          vad.released = true;
        },
      };
      vads.push(vad);
      return vad;
    },
    prepareVoice: async () => {
      calls.push("voice");
    },
    startRemote: async () => {
      calls.push("start");
    },
    stopRemote: async () => {
      calls.push("stop");
    },
    setAudioMode: async () => {
      calls.push("audio");
    },
    onReady: () => calls.push("ready"),
    onEnd: () => calls.push("end"),
    onState: (state) => states.push(state),
    ...patch,
  };
  return { session: createGlassesSession(steps), calls, states, vads };
}

const on = glassesSessionPlan({ enabled: true, orchestratorOn: true, hostId: "mac", language: "en" });

test("a session plan needs glasses mode, Angelo, a computer and its call language", () => {
  assert.deepEqual(on, { key: "mac|en", language: "en" });
  assert.equal(glassesSessionPlan({ enabled: false, orchestratorOn: true, hostId: "mac", language: "en" }), null);
  assert.equal(glassesSessionPlan({ enabled: true, orchestratorOn: false, hostId: "mac", language: "en" }), null);
  assert.equal(glassesSessionPlan({ enabled: true, orchestratorOn: true, hostId: null, language: "en" }), null);
  assert.equal(glassesSessionPlan({ enabled: true, orchestratorOn: true, hostId: "mac", language: null }), null);
});

test("re-renders with the same plan start the session once and settle on ready", async () => {
  const { session, calls, states } = harness();
  for (let render = 0; render < 20; render += 1) void session.sync({ ...on! });
  await session.sync(on);
  assert.deepEqual(calls, ["end", "voice", "start", "audio", "ready"]);
  assert.deepEqual(
    states.map((state) => state.phase),
    ["starting", "ready"],
  );
});

test("turning glasses mode off stops the remote session once and reports off", async () => {
  const { session, calls, states, vads } = harness();
  await session.sync(on);
  calls.length = 0;
  await session.sync(null);
  await session.sync(null);
  assert.deepEqual(calls, ["end", "stop"]);
  assert.equal(states.at(-1)?.phase, "off");
  assert.equal(vads[0]?.released, true);
});

test("turning off while starting never starts the remote session and frees what it made", async () => {
  const voice = deferred();
  const { session, calls, states, vads } = harness({
    prepareVoice: () => voice.promise,
  });
  const starting = session.sync(on);
  await new Promise((resolve) => setImmediate(resolve));
  const stopping = session.sync(null);
  voice.resolve();
  await Promise.all([starting, stopping]);
  assert.equal(calls.includes("start"), false);
  assert.equal(calls.includes("ready"), false);
  assert.equal(vads[0]?.released, true);
  assert.equal(states.at(-1)?.phase, "off");
});

test("a new plan waits for the old remote session to stop before starting again", async () => {
  const stopped = deferred();
  const { session, calls } = harness({
    stopRemote: async () => {
      calls.push("stop");
      await stopped.promise;
      calls.push("stopped");
    },
  });
  await session.sync(on);
  calls.length = 0;
  const switching = session.sync({ key: "mac|pt", language: "pt" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ["end", "stop"]);
  stopped.resolve();
  await switching;
  assert.deepEqual(calls, ["end", "stop", "stopped", "voice", "start", "audio", "ready"]);
});

test("a blocked microphone fails with a reason and starts nothing", async () => {
  const { session, calls, states } = harness({ microphoneAllowed: async () => false });
  await session.sync(on);
  assert.deepEqual(states.at(-1), { phase: "failed", error: MICROPHONE_BLOCKED });
  assert.equal(calls.includes("start"), false);
});

test("a failed start releases the speech detector and stops the remote session it began", async () => {
  const { session, calls, states, vads } = harness({
    setAudioMode: async () => {
      throw new Error("The audio session is busy.");
    },
  });
  await session.sync(on);
  assert.deepEqual(states.at(-1), { phase: "failed", error: "The audio session is busy." });
  assert.ok(calls.includes("stop"));
  assert.equal(vads[0]?.released, true);
});

test("a session running in the background outlives a dropped connection, but not turning glasses mode off", () => {
  const other = { key: "studio|en", language: "en" } as const;
  assert.equal(steadyGlassesPlan({ current: on, next: null, enabled: true, active: false }), on);
  assert.equal(steadyGlassesPlan({ current: on, next: other, enabled: true, active: false }), on);
  assert.equal(steadyGlassesPlan({ current: null, next: on, enabled: true, active: false }), null);
  assert.equal(steadyGlassesPlan({ current: on, next: other, enabled: true, active: true }), other);
  assert.equal(steadyGlassesPlan({ current: on, next: null, enabled: false, active: false }), null);
});
