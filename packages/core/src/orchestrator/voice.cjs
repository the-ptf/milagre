const fs = require("node:fs");
const path = require("node:path");
const { spokenLanguage, englishTerm, VOICE_DEFAULTS } = require("@milagre/shared/orchestrator-voice");

const MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";
const MODEL_FILE = "model.onnx";
const MODEL_SIZE = 325_532_232;
const IDLE_RELEASE_MS = 5 * 60 * 1000;
/** Lines made ahead wait this long for the app that speaks them, and no more than AHEAD_KEPT at once. */
const AHEAD_MS = 60_000;
const AHEAD_KEPT = 16;
const PUNCTUATION = /([.,;:!?…]+)/;
/** Kokoro's first run after loading takes about two seconds longer than the rest, so a call pays it on a throwaway line. */
const WARM_UP = "Hello.";

/**
 * The Orchestrator's spoken voice: Kokoro, run on this computer. The model downloads once into `dataDir/voice`, loads on
 * the first call and is released after five idle minutes. English goes through kokoro-js; Portuguese is phonemized with
 * eSpeak NG's Brazilian voice, with developer words ("git", "commit") kept in English.
 * @param {{ dataDir: string, onChange?: (state: { ready: boolean, received: number | null, size: number }) => void,
 *   load?: (options: { cacheDir: string, progress: (received: number) => void }) => Promise<any> }} options
 */
function createVoice({ dataDir, onChange = () => {}, load = loadKokoro, now = () => Date.now() }) {
  const cacheDir = path.join(dataDir, "voice");
  /** @type {Promise<any> | null} */
  let model = null;
  let received = /** @type {number | null} */ (null);
  let ready = false;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let idle = null;
  let tail = Promise.resolve();
  let generation = 0;
  let warmed = false;

  const downloaded = () => fs.existsSync(path.join(cacheDir, MODEL, "onnx", MODEL_FILE));
  const state = () => ({ ready: ready || (received === null && downloaded()), received, size: MODEL_SIZE });
  const announce = () => onChange(state());

  function loadModel() {
    if (idle) clearTimeout(idle);
    idle = setTimeout(() => {
      model = null;
      warmed = false;
    }, IDLE_RELEASE_MS);
    idle.unref?.();
    if (!model) {
      received = ready || downloaded() ? null : 0;
      announce();
      model = load({
        cacheDir,
        progress: (bytes) => {
          if (ready || received === null) return;
          received = bytes;
          announce();
        },
      }).then(
        (loaded) => {
          ready = true;
          received = null;
          announce();
          return loaded;
        },
        (error) => {
          model = null;
          received = null;
          announce();
          throw error;
        },
      );
    }
    return model.then(() => undefined);
  }

  /** Loads the model for a call and runs it once, so the call's first reply isn't the model's first run. */
  function prepare() {
    const loading = loadModel();
    if (!warmed) {
      warmed = true;
      make(WARM_UP, { language: "en" }).catch(() => {
        warmed = false;
      });
    }
    return loading;
  }

  /** Lines started before an app asked for them, by line and voice. */
  const made = new Map();
  const lineOf = (text) =>
    String(text ?? "")
      .trim()
      .slice(0, 1000);
  const keyOf = (line, voices) => [line, voices.language ?? "", voices.en ?? "", voices.pt ?? "", Number(voices.speed) || 1].join("\u0000");

  /** One stretch of speech, one at a time: the model isn't safe to run twice at once. A line made ahead is handed over. */
  function synthesize(text, voices = {}) {
    const line = lineOf(text);
    const key = keyOf(line, voices);
    const early = made.get(key);
    made.delete(key);
    if (early && now() - early.at < AHEAD_MS) return early.run;
    return make(line, voices);
  }

  /**
   * Starts the lines of a reply the moment the Orchestrator writes them, so an app on the call that asks for one a
   * moment later (a phone across the relay, say) gets it sooner or at once.
   */
  function ahead(lines, voices = {}) {
    for (const text of lines) {
      const line = lineOf(text);
      const key = keyOf(line, voices);
      if (!line || made.has(key)) continue;
      const run = make(line, voices);
      run.catch(() => {});
      made.set(key, { run, at: now() });
      if (made.size > AHEAD_KEPT) made.delete(made.keys().next().value);
    }
  }

  function make(line, voices) {
    if (!line) return Promise.resolve({ audio: new Float32Array(0), sampleRate: 24_000 });
    const asked = generation;
    const run = tail.then(async () => {
      if (asked !== generation) return { audio: new Float32Array(0), sampleRate: 24_000 };
      await loadModel();
      const tts = await model;
      const portuguese = (voices.language ?? spokenLanguage(line)) === "pt";
      const voice = portuguese ? (voices.pt ?? VOICE_DEFAULTS.pt) : (voices.en ?? VOICE_DEFAULTS.en);
      const speed = Math.min(2, Math.max(0.5, Number(voices.speed) || 1));
      const result = portuguese
        ? await tts.generate_from_ids(tts.tokenizer(await portuguesePhonemes(line), { truncation: true }).input_ids, { voice, speed })
        : await tts.generate(line, { voice, speed });
      return { audio: result.audio, sampleRate: result.sampling_rate };
    });
    tail = run.then(
      () => {},
      () => {},
    );
    return run;
  }

  /** Drops every line still waiting to be spoken, so the next reply isn't stuck behind one the user talked over. */
  const cancel = () => {
    generation += 1;
    made.clear();
  };

  return { status: async () => state(), prepare, synthesize, ahead, cancel };
}

async function loadKokoro({ cacheDir, progress }) {
  let transformers;
  try {
    transformers = require("@huggingface/transformers");
  } catch {
    throw new Error("The voice isn't installed on this computer. Calls need the Milagre desktop app.");
  }
  transformers.env.cacheDir = cacheDir;
  const { KokoroTTS } = require("kokoro-js");
  const files = new Map();
  return KokoroTTS.from_pretrained(MODEL, {
    dtype: "fp32",
    device: "cpu",
    progress_callback: (event) => {
      if (event.status !== "progress" || typeof event.loaded !== "number") return;
      files.set(event.file, event.loaded);
      progress([...files.values()].reduce((sum, bytes) => sum + bytes, 0));
    },
  });
}

const english = new Map();

/** eSpeak NG's IPA for `text` in `language` ("pt-br" or "en-us"). Each call is a fresh WebAssembly run, about 30 ms. */
async function espeak(text, language) {
  const { default: ESpeakNg } = await import("espeak-ng");
  const run = await ESpeakNg({
    arguments: ["--phonout", "out", "-q", "-v", language, "--ipa", "-f", "in"],
    preRun: [(module) => module.FS.writeFile("in", new TextEncoder().encode(text))],
  });
  return run.FS.readFile("out", { encoding: "utf8" }).replace(/\s+/g, " ").trim();
}

async function englishWord(word) {
  const key = word.toLowerCase();
  if (!english.has(key)) english.set(key, (await espeak(word, "en-us")).replace(/r/g, "ɹ"));
  return english.get(key);
}

/** Portuguese phonemes with punctuation kept for Kokoro's pauses, and English developer words said in English. */
async function portuguesePhonemes(text) {
  const parts = [];
  // espeak spells "hmm" out letter by letter in Portuguese ("agá eme eme"); "humm" is the hum.
  for (const piece of text.replace(/\bh+m+\b/gi, "humm").split(PUNCTUATION)) {
    if (!piece.trim()) continue;
    if (PUNCTUATION.test(piece)) {
      parts.push(piece);
      continue;
    }
    let run = [];
    const flush = async () => {
      if (run.length) parts.push(await espeak(run.join(" "), "pt-br"));
      run = [];
    };
    for (const word of piece.trim().split(/\s+/)) {
      if (englishTerm(word)) {
        await flush();
        parts.push(await englishWord(word.replace(/[^\p{L}\p{N}'-]/gu, "")));
      } else run.push(word);
    }
    await flush();
  }
  return parts.join(" ").replace(/\s+([.,;:!?…])/g, "$1");
}

/** Speech for the wire: 16-bit PCM, base64, so a phone over the relay gets it as plain JSON. */
function toWire({ audio, sampleRate }) {
  const pcm = new Int16Array(audio.length);
  for (let index = 0; index < audio.length; index += 1) pcm[index] = Math.max(-32768, Math.min(32767, Math.round(audio[index] * 32767)));
  return { audio: Buffer.from(pcm.buffer).toString("base64"), sampleRate };
}

module.exports = { createVoice, portuguesePhonemes, toWire };
