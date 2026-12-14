import { test } from "node:test";
import assert from "node:assert/strict";
import { createGlassesPtt, ECHO_MS, REPEAT_MS, type GlassesPttPhase, type GlassesPttSteps } from "./glasses-ptt.ts";

const settle = async (rounds = 1) => {
  for (let round = 0; round < rounds; round += 1) await new Promise((resolve) => setImmediate(resolve));
};

function harness(patch: Partial<GlassesPttSteps> = {}) {
  let clock = 1_000;
  let ready = true;
  let speaking = false;
  let ownAudioAt = Number.NEGATIVE_INFINITY;
  const calls: string[] = [];
  const phases: GlassesPttPhase[] = [];
  const errors: string[] = [];
  const own = (name: string) => {
    calls.push(name);
    ownAudioAt = clock;
  };
  const steps: GlassesPttSteps = {
    now: () => clock,
    ready: () => ready,
    ownAudioAt: () => ownAudioAt,
    speaking: () => speaking,
    stopSpeaking: () => {
      calls.push("speech:stop");
      speaking = false;
    },
    chime: async (kind) => own(`chime:${kind}`),
    prompt: async () => own("prompt"),
    openMic: async () => own("mic:open"),
    closeMic: async () => own("mic:close"),
    heardSoFar: () => new Float32Array([0.5]),
    transcribe: async (audio) => {
      calls.push(`transcribe:${audio.length}`);
      return "what is running";
    },
    respond: async (text) => own(`respond:${text}`),
    apologize: async (problem) => own(`sorry:${problem}`),
    onPhase: (phase) => phases.push(phase),
    onError: (message) => errors.push(message),
    ...patch,
  };
  const ptt = createGlassesPtt(steps);
  return {
    ptt,
    steps,
    calls,
    phases,
    errors,
    own,
    later: (ms: number) => (clock += ms),
    setReady: (value: boolean) => (ready = value),
    setSpeaking: (value: boolean) => (speaking = value),
  };
}

const TURN = ["chime:start", "prompt", "mic:open"];

test("a temple tap chimes, says the listening prompt once, then opens the microphone", async () => {
  const { ptt, calls, phases } = harness();
  ptt.press();
  await settle();
  assert.deepEqual(calls, TURN);
  assert.deepEqual(phases, ["opening", "listening"]);
  assert.equal(ptt.phase, "listening");
});

test("play/pause commands our own chime, prompt and microphone set off never start another turn", async () => {
  let echoes = 0;
  const box: { ptt?: ReturnType<typeof createGlassesPtt> } = {};
  const echoed = (name: string) => async () => {
    own(name);
    if ((echoes += 1) > 40) return;
    later(700);
    setImmediate(() => box.ptt?.press());
  };
  const { ptt, calls, own, later } = harness({
    chime: async (kind) => echoed(`chime:${kind}`)(),
    prompt: echoed("prompt"),
    openMic: echoed("mic:open"),
    closeMic: echoed("mic:close"),
    respond: echoed("respond"),
  });
  box.ptt = ptt;
  ptt.press();
  await settle(20);
  assert.deepEqual(calls, TURN);
  void ptt.end(new Float32Array(4));
  await settle(40);
  assert.deepEqual(calls, [...TURN, "mic:close", "chime:end", "transcribe:4", "respond"]);
  assert.equal(calls.filter((call) => call === "prompt").length, 1);
  assert.equal(ptt.phase, "idle");
});

test("one tap delivered several times opens one microphone", async () => {
  const { ptt, calls, later } = harness();
  ptt.press();
  ptt.press();
  later(REPEAT_MS - 1);
  ptt.press();
  await settle();
  assert.deepEqual(calls, TURN);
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
  later(ECHO_MS * 2);
  ptt.press();
  release();
  await settle();
  assert.deepEqual(calls, TURN);
});

test("a second tap ends the recording early, then the turn is written down, answered and goes back to idle", async () => {
  const { ptt, calls, phases, later } = harness();
  ptt.press();
  await settle();
  later(ECHO_MS);
  ptt.press();
  await settle(4);
  assert.deepEqual(calls, [...TURN, "mic:close", "chime:end", "transcribe:1", "respond:what is running"]);
  assert.deepEqual(phases, ["opening", "listening", "working", "idle"]);
});

test("silence ends the turn once even if a tap lands at the same time", async () => {
  const { ptt, calls, later } = harness();
  ptt.press();
  await settle();
  void ptt.end(new Float32Array(3));
  later(ECHO_MS);
  ptt.press();
  await settle(4);
  assert.deepEqual(calls.slice(3), ["mic:close", "chime:end", "transcribe:3", "respond:what is running"]);
});

test("a tap while the answer is being worked out is ignored", async () => {
  let reply!: () => void;
  const { ptt, calls, later } = harness({
    respond: () => new Promise<void>((resolve) => (reply = resolve)),
  });
  ptt.press();
  await settle();
  void ptt.end(new Float32Array(2));
  await settle(4);
  later(ECHO_MS);
  ptt.press();
  await settle();
  assert.equal(ptt.phase, "working");
  reply();
  await settle();
  assert.equal(ptt.phase, "idle");
  assert.equal(calls.filter((call) => call === "prompt").length, 1);
});

test("a tap while the answer is spoken stops it and starts a new turn", async () => {
  let reply!: () => void;
  const { ptt, calls, later, setSpeaking } = harness({
    respond: () => new Promise<void>((resolve) => (reply = resolve)),
    stopSpeaking: () => {
      calls.push("speech:stop");
      setSpeaking(false);
      reply();
    },
  });
  ptt.press();
  await settle();
  void ptt.end(new Float32Array(2));
  await settle(4);
  setSpeaking(true);
  later(ECHO_MS);
  ptt.press();
  await settle(4);
  assert.deepEqual(calls.slice(-4), ["speech:stop", ...TURN]);
  assert.equal(ptt.phase, "listening");
});

test("a tap while Milagre reads out a question stops it and listens", async () => {
  const { ptt, calls, setSpeaking } = harness();
  setSpeaking(true);
  ptt.press();
  await settle();
  assert.deepEqual(calls, ["speech:stop", ...TURN]);
});

test("taps do nothing until the session is ready", async () => {
  const { ptt, calls, setReady } = harness();
  setReady(false);
  ptt.press();
  await settle();
  assert.deepEqual(calls, []);
  assert.equal(ptt.phase, "idle");
});

test("hearing nothing says so once and goes back to idle without listening again", async () => {
  const { ptt, calls, later } = harness();
  ptt.press();
  await settle();
  void ptt.end(new Float32Array(0));
  await settle(4);
  later(ECHO_MS - 1);
  ptt.press();
  await settle();
  assert.deepEqual(calls, [...TURN, "mic:close", "chime:end", "sorry:not-heard"]);
  assert.equal(ptt.phase, "idle");
});

test("filler or a failed transcription each say one line and go idle", async () => {
  const quiet = harness({ transcribe: async () => " " });
  quiet.ptt.press();
  await settle();
  void quiet.ptt.end(new Float32Array(2));
  await settle(4);
  assert.deepEqual(quiet.calls.slice(-1), ["sorry:not-heard"]);

  const broken = harness({
    transcribe: async () => {
      throw new Error("model gone");
    },
  });
  broken.ptt.press();
  await settle();
  void broken.ptt.end(new Float32Array(2));
  await settle(4);
  assert.deepEqual(broken.calls.slice(-1), ["sorry:not-understood"]);
  assert.equal(broken.ptt.phase, "idle");
});

test("a message that can't be sent says so once and shows why", async () => {
  const { ptt, calls, errors } = harness({
    respond: async () => {
      throw new Error("Connect to a computer to use glasses mode.");
    },
  });
  ptt.press();
  await settle();
  void ptt.end(new Float32Array(2));
  await settle(4);
  assert.deepEqual(calls.slice(-1), ["sorry:not-sent"]);
  assert.deepEqual(errors, ["Connect to a computer to use glasses mode."]);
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
  later(ECHO_MS);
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
