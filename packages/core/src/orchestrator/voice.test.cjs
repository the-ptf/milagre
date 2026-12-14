const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createVoice } = require("./voice.cjs");

function fakeKokoro() {
  const spoken = [];
  let release = () => {};
  const tts = {
    generate: async (line) => {
      spoken.push(line);
      if (line === "slow.") await new Promise((resolve) => (release = resolve));
      return { audio: new Float32Array(10), sampling_rate: 24_000 };
    },
  };
  return { spoken, release: () => release(), load: async () => tts };
}

test("cancel drops the lines still queued, but not the one already speaking or lines asked for after it", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "voice-"));
  const kokoro = fakeKokoro();
  const voice = createVoice({ dataDir, load: kokoro.load });
  const first = voice.synthesize("slow.", { language: "en" });
  const queued = voice.synthesize("queued.", { language: "en" });
  await new Promise((resolve) => setImmediate(resolve));
  voice.cancel();
  const after = voice.synthesize("next reply.", { language: "en" });
  kokoro.release();
  assert.equal((await first).audio.length, 10);
  assert.equal((await queued).audio.length, 0);
  assert.equal((await after).audio.length, 10);
  assert.deepEqual(kokoro.spoken, ["slow.", "next reply."]);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test("lines made ahead are handed to the app that asks for them, once, for the same voice only", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "voice-"));
  const kokoro = fakeKokoro();
  let clock = 0;
  const voice = createVoice({ dataDir, load: kokoro.load, now: () => clock });
  const voices = { language: "en", en: "af_heart", speed: 1 };
  voice.ahead(["Two need you.", "Dark mode asks a question."], voices);
  voice.ahead(["Two need you."], voices);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await voice.synthesize(" Two need you. ", { speed: 1, en: "af_heart", language: "en" })).audio.length, 10);
  await voice.synthesize("Dark mode asks a question.", { ...voices, speed: 1.2 });
  await voice.synthesize("Dark mode asks a question.", voices);
  assert.deepEqual(kokoro.spoken, ["Two need you.", "Dark mode asks a question.", "Dark mode asks a question."]);
  await voice.synthesize("Two need you.", voices);
  assert.equal(kokoro.spoken.length, 4, "a line is handed over once");

  voice.ahead(["Stale."], voices);
  clock = 61_000;
  await voice.synthesize("Stale.", voices);
  assert.equal(kokoro.spoken.filter((line) => line === "Stale.").length, 2);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test("preparing for a call runs the model once on a throwaway line, before the first reply and only once per load", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "voice-"));
  const kokoro = fakeKokoro();
  const voice = createVoice({ dataDir, load: kokoro.load });
  await voice.prepare();
  await voice.prepare();
  await voice.synthesize("First reply.", { language: "en" });
  assert.deepEqual(kokoro.spoken, ["Hello.", "First reply."]);
  fs.rmSync(dataDir, { recursive: true, force: true });
});
