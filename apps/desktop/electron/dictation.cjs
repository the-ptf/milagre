const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { SPEECH_MODELS, silentPcm, whisperText } = require("@milagre/shared/dictation");

const IDLE_RELEASE_MS = 3 * 60 * 1000;
const PROGRESS_MS = 100;

/**
 * @typedef {{ file: string, size: number, sha256?: string, url?: string }} ModelFile
 * @typedef {{ id: string, engine?: "whisper" | "parakeet", size: number, files: readonly ModelFile[] }} Model
 * @typedef {{ id: string, ready: boolean, size: number, received: number | null }} ModelState
 * @typedef {{ transcribe: (audio: ArrayBuffer, options: { language: string, prompt: string }) => Promise<string>, release: () => Promise<void> }} Recognizer
 * @param {{ dataDir: string, models?: readonly Model[], fetch?: typeof globalThis.fetch,
 *   loadWhisper?: () => Promise<{ initWhisper: (options: { filePath: string, useGpu?: boolean }) => Promise<any> }>,
 *   loadSherpa?: () => Promise<{ OfflineRecognizer: { createAsync: (config: object) => Promise<any> } }>,
 *   onChange?: (state: ModelState) => void }} options
 */
function createDictation({
  dataDir,
  models = SPEECH_MODELS.desktop,
  fetch = globalThis.fetch,
  loadWhisper = async () => require("@fugood/whisper.node"),
  loadSherpa = async () => require("sherpa-onnx-node"),
  onChange = () => {},
}) {
  const folder = path.join(dataDir, "dictation");
  const pathOf = (/** @type {ModelFile} */ file) => path.join(folder, file.file);
  /** @type {Map<string, { promise: Promise<void>, controller: AbortController, received: number }>} */
  const downloads = new Map();
  /** @type {{ id: string, recognizer: Promise<Recognizer> } | null} */
  let context = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let idle = null;
  let tail = Promise.resolve();

  function modelOf(id) {
    const model = models.find((item) => item.id === id) ?? (id === undefined ? models[0] : undefined);
    if (!model) throw new Error(`There is no speech model named ${id}.`);
    return model;
  }

  function serial(work) {
    if (idle) clearTimeout(idle);
    idle = null;
    const next = tail.then(work);
    tail = next.catch(() => {});
    return next;
  }

  const ready = (/** @type {Model} */ model) =>
    Promise.all(
      model.files.map((file) =>
        fsp.stat(pathOf(file)).then(
          (stat) => stat.size === file.size,
          () => false,
        ),
      ),
    ).then((present) => present.every(Boolean));

  /** @returns {Promise<ModelState>} */
  async function stateOf(model) {
    return { id: model.id, ready: await ready(model), size: model.size, received: downloads.get(model.id)?.received ?? null };
  }

  const announce = (model) => void stateOf(model).then(onChange, () => {});

  function download(id) {
    const model = modelOf(id);
    const running = downloads.get(model.id);
    if (running) return running.promise;
    const controller = new AbortController();
    const entry = { controller, received: 0, promise: Promise.resolve() };
    entry.promise = (async () => {
      if (await ready(model)) return;
      let reported = 0;
      for (const file of model.files) {
        const present = await fsp.stat(pathOf(file)).then(
          (stat) => stat.size === file.size,
          () => false,
        );
        if (present) {
          entry.received += file.size;
          continue;
        }
        await fsp.mkdir(path.dirname(pathOf(file)), { recursive: true });
        const partial = `${pathOf(file)}.${randomUUID()}.part`;
        try {
          const response = await fetch(/** @type {string} */ (file.url), { signal: controller.signal });
          if (!response.ok || !response.body) throw new Error(`The speech model didn't download (HTTP ${response.status}).`);
          const hash = createHash("sha256");
          const body = Readable.fromWeb(/** @type {any} */ (response.body));
          body.on("data", (chunk) => {
            hash.update(chunk);
            entry.received += chunk.length;
            if (Date.now() - reported < PROGRESS_MS) return;
            reported = Date.now();
            onChange({ id: model.id, ready: false, size: model.size, received: entry.received });
          });
          await pipeline(body, fs.createWriteStream(partial), { signal: controller.signal });
          if (hash.digest("hex") !== file.sha256) throw new Error("The speech model download was damaged. Try again.");
          await fsp.rename(partial, pathOf(file));
        } finally {
          await fsp.rm(partial, { force: true });
        }
      }
    })().finally(() => {
      downloads.delete(model.id);
      announce(model);
    });
    downloads.set(model.id, entry);
    onChange({ id: model.id, ready: false, size: model.size, received: 0 });
    return entry.promise;
  }

  function cancel(id) {
    downloads.get(modelOf(id).id)?.controller.abort();
  }

  function release() {
    if (idle) clearTimeout(idle);
    idle = null;
    const current = context;
    context = null;
    return current?.recognizer.then((recognizer) => recognizer.release()).catch(() => {});
  }

  const threads = () => Math.max(1, Math.min(8, os.availableParallelism() - 1));

  /** @returns {Promise<Recognizer>} */
  async function openWhisper(/** @type {Model} */ model) {
    const native = await loadWhisper();
    const whisper = await native.initWhisper({ filePath: pathOf(/** @type {ModelFile} */ (model.files[0])), useGpu: true });
    return {
      async transcribe(audio, { language, prompt }) {
        const { promise } = whisper.transcribeData(audio, { language, prompt: prompt || undefined, temperature: 0, maxThreads: threads() });
        const { result, segments } = await promise;
        return whisperText(result, segments, prompt);
      },
      release: () => whisper.release(),
    };
  }

  /** @returns {Promise<Recognizer>} */
  async function openParakeet(/** @type {Model} */ model) {
    const sherpa = await loadSherpa();
    const file = (/** @type {string} */ name) => pathOf(/** @type {ModelFile} */ (model.files.find((item) => item.file.endsWith(`/${name}`))));
    const recognizer = await sherpa.OfflineRecognizer.createAsync({
      featConfig: { sampleRate: 16000, featureDim: 80 },
      modelConfig: {
        transducer: { encoder: file("encoder.int8.onnx"), decoder: file("decoder.int8.onnx"), joiner: file("joiner.int8.onnx") },
        tokens: file("tokens.txt"),
        numThreads: Math.min(4, threads()),
        provider: "cpu",
        modelType: "nemo_transducer",
        debug: 0,
      },
      decodingMethod: "greedy_search",
    });
    return {
      async transcribe(audio) {
        const pcm = new Int16Array(audio, 0, audio.byteLength >> 1);
        const stream = recognizer.createStream();
        stream.acceptWaveform({ sampleRate: 16000, samples: Float32Array.from(pcm, (value) => value / 32768) });
        const result = await recognizer.decodeAsync(stream);
        return String(result?.text ?? "").trim();
      },
      release: async () => {},
    };
  }

  async function warm(model) {
    await download(model.id);
    if (context && context.id !== model.id) await release();
    if (!context) {
      const recognizer = model.engine === "parakeet" ? openParakeet(model) : openWhisper(model);
      const loading = { id: model.id, recognizer };
      context = loading;
      recognizer.catch(() => {
        if (context === loading) context = null;
      });
    }
    return context.recognizer;
  }

  function keepWarm() {
    if (idle) clearTimeout(idle);
    idle = setTimeout(() => void serial(release), IDLE_RELEASE_MS);
    idle.unref?.();
  }

  /**
   * @param {{ audio: ArrayBuffer, language?: string, prompt?: string, model?: string }} request
   */
  async function transcribe({ audio, language = "auto", prompt = "", model: id }) {
    if (!(audio instanceof ArrayBuffer) || audio.byteLength < 3200 || silentPcm(new Int16Array(audio, 0, audio.byteLength >> 1))) return { text: "" };
    if (idle) clearTimeout(idle);
    const recognizer = await warm(modelOf(id));
    try {
      return { text: await recognizer.transcribe(audio, { language, prompt }) };
    } finally {
      keepWarm();
    }
  }

  async function remove(id) {
    const model = modelOf(id);
    cancel(model.id);
    await downloads.get(model.id)?.promise.catch(() => {});
    await serial(async () => {
      if (context?.id === model.id) await release();
      for (const file of model.files) await fsp.rm(pathOf(file), { force: true });
    });
    announce(model);
  }

  return {
    status: () => Promise.all(models.map(stateOf)),
    download,
    cancel,
    remove,
    prepare: (id) =>
      serial(async () => {
        await warm(modelOf(id));
        keepWarm();
      }),
    transcribe: (request) => serial(() => transcribe(request)),
    release: () => serial(release),
  };
}

/** The renderer's dictation and speech-model controls, over these channels. */
function registerDictation(ipcMain, dictation) {
  ipcMain.handle("app:dictation-status", () => dictation.status());
  ipcMain.handle("app:dictation-download", (_event, id) => dictation.download(id));
  ipcMain.handle("app:dictation-cancel", (_event, id) => dictation.cancel(id));
  ipcMain.handle("app:dictation-remove", (_event, id) => dictation.remove(id));
  ipcMain.handle("app:dictation-prepare", (_event, id) => dictation.prepare(id));
  ipcMain.handle("app:dictation-transcribe", (_event, request) => dictation.transcribe(request ?? {}));
}

module.exports = { createDictation, registerDictation };
