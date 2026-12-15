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
    openMic: async () => own("mic:open"),
    closeMic: async () => own("mic:close"),
    listenAgain: () => calls.push("listen"),
    think: () => {
      calls.push("think");
      let on = true;
      return () => {
        if (on) calls.push("think:stop");
        on = false;
      };
    },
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
    calls,
    phases,
    errors,
    own,
    later: (ms: number) => (clock += ms),
    setReady: (value: boolean) => (ready = value),
    setSpeaking: (value: boolean) => (speaking = value),
  };
}

const START = ["chime:tap", "mic:open", "chime:start", "listen"];

test("a temple tap opens the microphone, chimes once it listens, and starts the call", async () => {
  const { ptt, calls, phases } = harness();
  ptt.press();
  await settle();
  assert.deepEqual(calls, START);
  assert.deepEqual(phases, ["opening", "listening"]);
});

test("each pause in speech is answered and the call keeps listening without another tap", async () => {
  const { ptt, calls, phases } = harness();
  ptt.press();
  await settle();
  void ptt.end(new Float32Array(4));
  await settle(4);
  void ptt.end(new Float32Array(2));
  await settle(4);
  assert.deepEqual(calls, [
    ...START,
    "think",
    "transcribe:4",
    "respond:what is running",
    "think:stop",
    "listen",
    "think",
    "transcribe:2",
    "respond:what is running",
    "think:stop",
    "listen",
  ]);
  assert.deepEqual(phases, ["opening", "listening", "working", "listening", "working", "listening"]);
});

test("the next tap hangs up: it closes the microphone and plays the end chime", async () => {
  const { ptt, calls, later } = harness();
  ptt.press();
  await settle();
  later(ECHO_MS);
  ptt.press();
  await settle(4);
  assert.deepEqual(calls, [...START, "chime:end", "mic:close"]);
  assert.equal(ptt.phase, "idle");
});

test("a tap one second after the start chime hangs up instead of being taken for an echo", async () => {
  const { ptt, calls, later } = harness();
  ptt.press();
  await settle();
  later(1_000);
  ptt.press();
  await settle(4);
  assert.deepEqual(calls, [...START, "chime:end", "mic:close"]);
});

test("hanging up while Angelo answers stops the answer and never listens again", async () => {
  let reply!: () => void;
  const { ptt, calls, later, setSpeaking } = harness({
    respond: () => new Promise<void>((resolve) => (reply = resolve)),
  });
  ptt.press();
  await settle();
  void ptt.end(new Float32Array(2));
  await settle(4);
  setSpeaking(true);
  later(ECHO_MS);
  ptt.press();
  await settle(4);
  reply();
  await settle(4);
  assert.deepEqual(calls.slice(START.length), ["think", "transcribe:2", "think:stop", "speech:stop", "chime:end", "mic:close"]);
  assert.equal(ptt.phase, "idle");
});

test("play/pause commands our own chimes and microphone set off never hang up or restart the call", async () => {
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
    openMic: echoed("mic:open"),
    closeMic: echoed("mic:close"),
  });
  box.ptt = ptt;
  ptt.press();
  await settle(20);
  assert.deepEqual(calls, START);
  assert.equal(ptt.phase, "listening");
});

test("one tap delivered several times starts one call", async () => {
  const { ptt, calls, later } = harness();
  ptt.press();
  ptt.press();
  later(REPEAT_MS - 1);
  ptt.press();
  await settle();
  assert.deepEqual(calls, START);
});

test("silence with nothing said keeps listening without a word", async () => {
  const { ptt, calls } = harness();
  ptt.press();
  await settle();
  void ptt.end(new Float32Array(0));
  await settle(4);
  assert.deepEqual(calls, [...START, "listen"]);
  assert.equal(ptt.phase, "listening");
});

test("a failed transcription says so once and keeps listening", async () => {
  const { ptt, calls } = harness({
    transcribe: async () => {
      throw new Error("model gone");
    },
  });
  ptt.press();
  await settle();
  void ptt.end(new Float32Array(2));
  await settle(4);
  assert.deepEqual(calls.slice(START.length), ["think", "sorry:not-understood", "think:stop", "listen"]);
  assert.equal(ptt.phase, "listening");
});

test("a second or more of speech that transcribes to nothing says it didn't catch that; a short blip stays quiet", async () => {
  const { ptt, calls } = harness({ transcribe: async () => "" });
  ptt.press();
  await settle();
  void ptt.end(new Float32Array(16_000));
  await settle(4);
  void ptt.end(new Float32Array(800));
  await settle(4);
  assert.deepEqual(calls.slice(START.length), ["think", "sorry:not-understood", "think:stop", "listen", "think", "think:stop", "listen"]);
});

test("a message that can't be sent says so once, shows why and keeps listening", async () => {
  const { ptt, calls, errors } = harness({
    respond: async () => {
      throw new Error("Connect to a computer to use glasses mode.");
    },
  });
  ptt.press();
  await settle();
  void ptt.end(new Float32Array(2));
  await settle(4);
  assert.deepEqual(calls.slice(-3), ["sorry:not-sent", "think:stop", "listen"]);
  assert.deepEqual(errors, ["Connect to a computer to use glasses mode."]);
});

test("taps do nothing until the session is ready", async () => {
  const { ptt, calls, setReady } = harness();
  setReady(false);
  ptt.press();
  await settle();
  assert.deepEqual(calls, []);
  assert.equal(ptt.phase, "idle");
});

test("a tap while Milagre reads out a question stops it and starts the call", async () => {
  const { ptt, calls, setSpeaking } = harness();
  setSpeaking(true);
  ptt.press();
  await settle();
  assert.deepEqual(calls, ["speech:stop", ...START]);
});

test("a microphone that won't open says so in the glasses and lets the next tap try again", async () => {
  let attempts = 0;
  const { ptt, calls, errors, later } = harness({
    openMic: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("The microphone is in use.");
    },
  });
  ptt.press();
  await settle();
  assert.deepEqual(errors, ["The microphone is in use."]);
  assert.deepEqual(calls, ["chime:tap", "sorry:no-microphone"]);
  assert.equal(ptt.phase, "idle");
  later(ECHO_MS);
  ptt.press();
  await settle();
  assert.equal(ptt.phase, "listening");
});

test("ending the session while the microphone opens closes it again", async () => {
  let release!: () => void;
  const { ptt, calls } = harness({
    openMic: () => {
      calls.push("mic:open");
      return new Promise<void>((resolve) => (release = resolve));
    },
  });
  ptt.press();
  await settle();
  ptt.reset();
  release();
  await settle();
  assert.equal(ptt.phase, "idle");
  assert.deepEqual(calls, ["chime:tap", "mic:open", "mic:close", "mic:close"]);
});
