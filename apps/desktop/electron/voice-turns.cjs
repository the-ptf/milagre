const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");

const MODELS = {
  vad: { file: "silero-vad.onnx", url: "https://huggingface.co/onnx-community/silero-vad/resolve/main/onnx/model.onnx" },
  turn: { file: "smart-turn-v3.2-cpu.onnx", url: "https://huggingface.co/pipecat-ai/smart-turn-v3/resolve/main/smart-turn-v3.2-cpu.onnx" },
};
const FRAME = 512;
const TURN_SAMPLES = 8 * 16_000;

/**
 * Who has the floor on a call, on this computer: Silero VAD says whether a 32 ms frame is speech, and Smart Turn says
 * whether what was said so far is a finished turn. Both models are a few MB and download next to the voice.
 * @param {{ dataDir: string, fetch?: typeof globalThis.fetch }} options
 */
function createTurnDetection({ dataDir, fetch = globalThis.fetch }) {
  const folder = path.join(dataDir, "voice", "turns");
  /** @type {Promise<{ ort: any, vad: any, turn: any, features: any }> | null} */
  let loaded = null;
  let state = null;

  async function fetchModel({ file, url }) {
    const target = path.join(folder, file);
    if (fs.existsSync(target)) return target;
    await fsp.mkdir(folder, { recursive: true });
    const response = await fetch(url);
    if (!response.ok) throw new Error(`The turn-taking model didn't download (HTTP ${response.status}).`);
    const partial = `${target}.part`;
    await fsp.writeFile(partial, Buffer.from(await response.arrayBuffer()));
    await fsp.rename(partial, target);
    return target;
  }

  function prepare() {
    loaded ??= (async () => {
      const ort = require("onnxruntime-node");
      const { WhisperFeatureExtractor } = require("@huggingface/transformers");
      const [vadPath, turnPath] = await Promise.all([fetchModel(MODELS.vad), fetchModel(MODELS.turn)]);
      return {
        ort,
        vad: await ort.InferenceSession.create(vadPath),
        turn: await ort.InferenceSession.create(turnPath),
        features: new WhisperFeatureExtractor({
          feature_size: 80,
          sampling_rate: 16_000,
          hop_length: 160,
          chunk_length: 8,
          n_fft: 400,
          n_samples: TURN_SAMPLES,
          nb_max_frames: 800,
          padding_value: 0,
        }),
      };
    })().catch((error) => {
      loaded = null;
      throw error;
    });
    return loaded.then(() => undefined);
  }

  /** The chance each 512-sample, 16 kHz frame is speech, in order; the model keeps state between calls until `reset`. */
  async function speech(frames) {
    const { ort, vad } = /** @type {any} */ (await loaded);
    const rate = new ort.Tensor("int64", BigInt64Array.from([16_000n]), []);
    const chances = [];
    for (const frame of frames) {
      if (!(frame instanceof Float32Array) || frame.length !== FRAME) continue;
      state ??= new ort.Tensor("float32", new Float32Array(256), [2, 1, 128]);
      const result = await vad.run({ input: new ort.Tensor("float32", frame, [1, FRAME]), state, sr: rate });
      state = result.stateN;
      chances.push(result.output.data[0]);
    }
    return chances;
  }

  /** The chance the speaker has finished, from up to the last 8 s of their turn (16 kHz), padded at the start. */
  async function finished(audio) {
    const { turn, features } = /** @type {any} */ (await loaded);
    const tail = audio.subarray(Math.max(0, audio.length - TURN_SAMPLES));
    const padded = new Float32Array(TURN_SAMPLES);
    const mean = tail.reduce((sum, value) => sum + value, 0) / (tail.length || 1);
    const spread = Math.sqrt(tail.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (tail.length || 1)) || 1;
    for (let index = 0; index < tail.length; index += 1) padded[TURN_SAMPLES - tail.length + index] = (tail[index] - mean) / spread;
    const { input_features } = await features(padded);
    return (await turn.run({ input_features })).logits.data[0];
  }

  return {
    prepare,
    speech,
    finished,
    reset: () => {
      state = null;
    },
  };
}

/** The renderer's voice call asks the main process for turn detection over these channels. */
function registerTurnDetection(ipcMain, options) {
  const turns = createTurnDetection(options);
  ipcMain.handle("app:voice-turns-prepare", () => turns.prepare());
  ipcMain.handle("app:voice-speech", (_event, frames) => turns.speech(Array.isArray(frames) ? frames : []));
  ipcMain.handle("app:voice-speech-reset", () => turns.reset());
  ipcMain.handle("app:voice-finished", (_event, audio) => turns.finished(audio instanceof Float32Array ? audio : new Float32Array(0)));
  return turns;
}

module.exports = { createTurnDetection, registerTurnDetection };
