import { useSyncExternalStore } from "react";
import { Alert, AppState, Platform } from "react-native";
import { Directory, File, Paths } from "expo-file-system";
import { getNetworkStateAsync, NetworkStateType } from "expo-network";
import { phoneSpeechModels, silentPcm, whisperLanguage, whisperPrompt, whisperText, type SpeechModel, type SpeechModelFile } from "@milagre/shared/dictation";
import type { Transcriber } from "./voice-transcription";
import { serializeTranscription } from "./voice-transcription-queue";
import { openParakeet, parakeetAvailable } from "./voice-parakeet";

const folder = new Directory(Paths.document, "whisper");
const fileOf = (file: SpeechModelFile) => new File(folder, file.file);
const IDLE_RELEASE_MS = 3 * 60 * 1000;
const SPACE_MARGIN = 200e6;

export const PHONE_MODELS = phoneSpeechModels(Platform.OS).filter((model) => model.engine === "whisper" || parakeetAvailable);
export const phoneModel = (id: unknown): SpeechModel => PHONE_MODELS.find((model) => model.id === id) ?? PHONE_MODELS[0]!;
export const megabytes = (bytes: number) => Math.round(bytes / 1e6);

type WhisperContext = {
  transcribeData(
    audio: ArrayBuffer,
    options: {
      language: string;
      prompt?: string;
      temperature: number;
      translate: boolean;
    },
  ): {
    promise: Promise<{ result: string; segments?: { text: string }[] }>;
  };
  release(): Promise<void>;
};
// the react-native condition) doesn't typecheck against this app's React Native.
const initWhisper = (options: { filePath: string; useGpu: boolean }): Promise<WhisperContext> =>
  (
    require("whisper.rn/index") as {
      initWhisper: (options: { filePath: string; useGpu: boolean }) => Promise<WhisperContext>;
    }
  ).initWhisper(options);

type Engine = {
  transcribe(audio: ArrayBuffer, language: string, terms: readonly string[]): Promise<string>;
  release(): Promise<unknown>;
};

export type SpeechModelState = { ready: boolean; received: number | null };

const downloads = new Map<string, { promise: Promise<void>; controller: AbortController; received: number }>();
let states: Readonly<Record<string, SpeechModelState>> | null = null;
const listeners = new Set<() => void>();
let context: { id: string; gpu: boolean; engine: Promise<Engine> } | null = null;
let idle: ReturnType<typeof setTimeout> | null = null;

// ponytail: the phone checks the size of the pinned revision, not its hash (expo-file-system here has no file digest);
// desktop checks the SHA-256 (apps/desktop/electron/dictation.cjs).
function fileReady(file: SpeechModelFile) {
  const local = fileOf(file);
  return local.exists && local.size === file.size;
}

const readyOf = (model: SpeechModel) => model.files.every(fileReady);

function snapshot() {
  states ??= Object.fromEntries(PHONE_MODELS.map((model) => [model.id, { ready: readyOf(model), received: null }]));
  return states;
}

function update(model: SpeechModel) {
  states = { ...snapshot(), [model.id]: { ready: readyOf(model), received: downloads.get(model.id)?.received ?? null } };
  for (const listener of listeners) listener();
}

export function useSpeechModels() {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, snapshot);
}

async function downloadFile(file: SpeechModelFile, signal: AbortSignal, onProgress: (bytes: number) => void) {
  const nested = file.file.lastIndexOf("/");
  const parent = nested < 0 ? folder : new Directory(folder, file.file.slice(0, nested));
  if (!parent.exists) await parent.create({ intermediates: true });
  const partial = new File(folder, `${file.file}.part`);
  if (partial.exists) await partial.delete();
  let moved = false;
  try {
    await File.downloadFileAsync(file.url, partial, { signal, onProgress: ({ bytesWritten }) => onProgress(Math.min(bytesWritten, file.size)) });
    if (partial.size !== file.size) throw new Error("The speech model download was cut off. Try again.");
    const local = fileOf(file);
    if (local.exists) await local.delete();
    await partial.move(local);
    moved = true;
  } finally {
    if (!moved && partial.exists) await partial.delete();
  }
}

function downloadSpeechModel(id: string): Promise<void> {
  const model = phoneModel(id);
  const running = downloads.get(model.id);
  if (running) return running.promise;
  if (readyOf(model)) return Promise.resolve();
  const controller = new AbortController();
  const entry = { controller, received: 0, promise: Promise.resolve() };
  entry.promise = (async () => {
    const missing = model.files.filter((file) => !fileReady(file));
    const needed = missing.reduce((sum, file) => sum + file.size, 0);
    const free = Paths.availableDiskSpace;
    if (free < needed + SPACE_MARGIN)
      throw new Error(`${model.name} needs ${megabytes(needed + SPACE_MARGIN)} MB free. This phone has ${megabytes(free)} MB. Free up space and try again.`);
    if (!folder.exists) await folder.create({ intermediates: true });
    let done = model.size - needed;
    let reported = 0;
    for (const file of missing) {
      await downloadFile(file, controller.signal, (bytes) => {
        entry.received = done + bytes;
        if (Date.now() - reported < 100) return;
        reported = Date.now();
        update(model);
      });
      done += file.size;
    }
  })().finally(() => {
    downloads.delete(model.id);
    update(model);
  });
  downloads.set(model.id, entry);
  update(model);
  return entry.promise;
}

const declined = () => Object.assign(new Error("The download was cancelled."), { name: "AbortError" });

function confirmCellular(model: SpeechModel) {
  return new Promise<boolean>((resolve) =>
    Alert.alert(
      "Download on cellular data?",
      `${model.name} is ${megabytes(model.size)} MB. Wi-Fi keeps it off your data plan.`,
      [
        { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
        { text: "Download", onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    ),
  );
}

/** Downloads a model someone picked. On cellular data it asks first; a "no" rejects with an `AbortError`, as a cancel does. */
export async function fetchSpeechModel(id: string): Promise<void> {
  const model = phoneModel(id);
  if (!readyOf(model) && !downloads.has(model.id)) {
    const network = await getNetworkStateAsync().catch(() => null);
    if (network?.type === NetworkStateType.CELLULAR && !(await confirmCellular(model))) throw declined();
  }
  return downloadSpeechModel(model.id);
}

export function cancelSpeechModel(id: string) {
  downloads.get(phoneModel(id).id)?.controller.abort();
}

async function release() {
  const current = context;
  context = null;
  if (idle) clearTimeout(idle);
  idle = null;
  await current?.engine.then((engine) => engine.release()).catch(() => {});
}

function keepWarm() {
  if (idle) clearTimeout(idle);
  idle = setTimeout(() => void serializeTranscription(release), IDLE_RELEASE_MS);
}

AppState.addEventListener("memoryWarning", () => void serializeTranscription(release));

export async function deleteSpeechModel(id: string) {
  const model = phoneModel(id);
  cancelSpeechModel(model.id);
  await downloads.get(model.id)?.promise.catch(() => {});
  await serializeTranscription(async () => {
    if (context?.id === model.id) await release();
    const [first] = model.files;
    const root = first!.file.split("/")[0]!;
    const local = root === first!.file ? new File(folder, root) : new Directory(folder, root);
    if (local.exists) await local.delete();
  });
  update(model);
}

/** iOS stops an app's graphics work in the background, and Whisper then fails instead of falling back to the processor. */
const gpuAllowed = () => Platform.OS !== "ios" || AppState.currentState !== "background";

async function openWhisper(model: SpeechModel, gpu: boolean): Promise<Engine> {
  const whisper = await initWhisper({ filePath: fileOf(model.files[0]!).uri, useGpu: gpu });
  return {
    async transcribe(audio, language, terms) {
      const spoken = whisperLanguage(language, model);
      const prompt = whisperPrompt(terms, spoken);
      const { promise } = whisper.transcribeData(audio, { language: spoken, prompt: prompt || undefined, temperature: 0, translate: false });
      const { result, segments } = await promise;
      return whisperText(result, segments, prompt);
    },
    release: () => whisper.release(),
  };
}

const openEngine = (model: SpeechModel, gpu: boolean): Promise<Engine> =>
  model.engine === "whisper" ? openWhisper(model, gpu) : openParakeet(new Directory(folder, model.files[0]!.file.split("/")[0]!).uri);

async function warm(model: SpeechModel) {
  const gpu = model.engine !== "whisper" || gpuAllowed();
  if (context && (context.id !== model.id || context.gpu !== gpu)) await release();
  if (!context) {
    if (!readyOf(model)) throw new Error(`Download ${model.name} in Settings › Speech model first.`);
    const loading = { id: model.id, gpu, engine: openEngine(model, gpu) };
    context = loading;
    loading.engine.catch(() => {
      if (context === loading) context = null;
    });
  }
  return context.engine;
}

export function getTranscriber(): Transcriber {
  return {
    missingModel: (_language, id) => {
      const model = phoneModel(id);
      return readyOf(model) ? null : model.id;
    },
    prepare: (_language, id) =>
      serializeTranscription(async () => {
        await warm(phoneModel(id));
        keepWarm();
      }),
    transcribe: (audio, { language, terms, model: id }) =>
      serializeTranscription(async () => {
        if (silentPcm(new Int16Array(audio))) return "";
        if (idle) clearTimeout(idle);
        const model = phoneModel(id);
        const run = async () => (await warm(model)).transcribe(audio, language, terms);
        try {
          return await run().catch((cause) => {
            if (!context?.gpu || gpuAllowed() || model.engine !== "whisper") throw cause;
            return run();
          });
        } finally {
          keepWarm();
        }
      }),
  };
}
