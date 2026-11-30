import { Directory, File, Paths } from "expo-file-system";
import { FRAME, pcm16 } from "@milagre/shared/voice-turns";

const MODEL = "ggml-silero-v5.1.2.bin";
const MODEL_URL = `https://huggingface.co/ggml-org/whisper-vad/resolve/main/${MODEL}`;
const MODEL_SIZE = 885_098;
/** The rolling window Silero reads, and how often it reads it: 0.8 s every 4 frames (~128 ms). */
const WINDOW = 12_800;
const EVERY = 4;
/** Speech that ended within this much of the window's end still counts as talking now. */
const RECENT_MS = 160;

type VadContext = { detectSpeechData(audio: ArrayBuffer, options: Record<string, number>): Promise<{ t0: number; t1: number }[]>; release(): Promise<void> };

const initWhisperVad = (options: { filePath: string }): Promise<VadContext> =>
  (require("whisper.rn/index") as { initWhisperVad: (options: { filePath: string }) => Promise<VadContext> }).initWhisperVad(options);

const folder = new Directory(Paths.document, "whisper");

async function modelFile() {
  const file = new File(folder, MODEL);
  if (file.exists && file.size === MODEL_SIZE) return file;
  if (!folder.exists) folder.create({ intermediates: true });
  const response = await fetch(MODEL_URL);
  if (!response.ok) throw new Error(`The speech detector didn't download (HTTP ${response.status}).`);
  if (file.exists) file.delete();
  file.create();
  await file.write(new Uint8Array(await response.arrayBuffer()));
  return file;
}

/**
 * Silero speech detection on the phone, through whisper.rn: the same model the desktop runs, so a call tells speech
 * from noise the same way. It reads the last 0.8 s every ~128 ms and answers, per frame, the chance someone is talking.
 */
export async function createPhoneSilero() {
  const vad = await initWhisperVad({ filePath: (await modelFile()).uri.replace(/^file:\/\//, "") });
  const ring = new Float32Array(WINDOW);
  let at = 0;
  let filled = 0;
  let count = 0;
  let busy = false;
  let chance = 0;
  return {
    feed(frame: Float32Array) {
      ring.set(frame, at);
      at = (at + FRAME) % WINDOW;
      filled = Math.min(WINDOW, filled + FRAME);
      count += 1;
      if (!busy && count % EVERY === 0 && filled === WINDOW) {
        busy = true;
        const ordered = new Float32Array(WINDOW);
        ordered.set(ring.subarray(at));
        ordered.set(ring.subarray(0, at), WINDOW - at);
        void vad
          .detectSpeechData(pcm16(ordered), { threshold: 0.5, minSpeechDurationMs: 90, minSilenceDurationMs: 80, speechPadMs: 0 })
          .then((segments) => {
            const last = segments.at(-1);
            chance = last && WINDOW / 16 - last.t1 * 10 <= RECENT_MS ? 0.9 : 0.05;
            return chance;
          })
          .catch(() => {})
          .finally(() => {
            busy = false;
          });
      }
      return chance;
    },
    release: () => vad.release().catch(() => {}),
  };
}

export type PhoneSilero = Awaited<ReturnType<typeof createPhoneSilero>>;
