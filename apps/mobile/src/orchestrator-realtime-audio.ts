import { createAudioPlayer, type AudioPlayer } from "expo-audio";
import type { File } from "expo-file-system";
import { REALTIME_RATE, pcmBytes } from "@milagre/shared/realtime-voice";
import { envelope, soundFile } from "./orchestrator-call-audio";

/** The reply starts once this much of it has come in, or `START_WAIT_MS` after its first piece, whichever is first. */
const START_BYTES = REALTIME_RATE * 2 * 0.5;
const START_WAIT_MS = 250;
const BYTES_PER_MS = (REALTIME_RATE * 2) / 1000;

type Piece = { player: AudioPlayer; file: File; bytes: number; loudness: number[]; follow: ReturnType<typeof setInterval> };

/**
 * Plays a realtime reply as it streams in. expo-audio plays files, not a stream, so what has arrived is written to a
 * WAV and played; whatever arrives meanwhile is the next file. OpenAI sends speech faster than it is spoken, so a reply
 * is two or three files. `onLost` means one of them couldn't be written, so part of the reply is missing. `stop` says how much of which item was heard, for OpenAI to forget the rest.
 */
export function createPcmPlayer({ level, onIdle, onLost }: { level: { current: number }; onIdle: () => void; onLost: () => void }) {
  let waiting: Uint8Array[] = [];
  let waitingBytes = 0;
  let itemId = "";
  let heardMs = 0;
  let piece: Piece | null = null;
  let writing = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let generation = 0;

  const take = () => {
    const bytes = new Uint8Array(waitingBytes);
    let at = 0;
    for (const chunk of waiting) {
      bytes.set(chunk, at);
      at += chunk.length;
    }
    waiting = [];
    waitingBytes = 0;
    return bytes;
  };

  const release = (ended: Piece) => {
    clearInterval(ended.follow);
    ended.player.remove();
    if (ended.file.exists) ended.file.delete();
  };

  const finished = (ended: Piece) => {
    release(ended);
    if (piece !== ended) return;
    heardMs += ended.bytes / BYTES_PER_MS;
    piece = null;
    level.current = 0;
    if (waitingBytes) void playNext();
    else onIdle();
  };

  async function playNext() {
    if (timer) clearTimeout(timer);
    timer = null;
    if (piece || writing || !waitingBytes) return;
    const mine = generation;
    const bytes = take();
    writing = true;
    const file = await soundFile(bytes, REALTIME_RATE).catch(() => null);
    writing = false;
    if (!file || mine !== generation) {
      file?.delete();
      const lost = mine === generation;
      if (lost) onLost();
      if (waitingBytes) void playNext();
      else if (lost) onIdle();
      return;
    }
    const player = createAudioPlayer({ uri: file.uri });
    const loudness = envelope(new Int16Array(bytes.buffer, 0, bytes.byteLength >> 1), REALTIME_RATE);
    const current: Piece = {
      player,
      file,
      bytes: bytes.byteLength,
      loudness,
      follow: setInterval(() => {
        level.current = Math.min(1, (loudness[Math.floor(player.currentTime * 20)] ?? 0) * 6);
      }, 60),
    };
    piece = current;
    player.addListener("playbackStatusUpdate", (status) => {
      if (status.didJustFinish) finished(current);
    });
    player.play();
  }

  return {
    add(base64: string, item: string) {
      if (item !== itemId) {
        itemId = item;
        heardMs = 0;
      }
      const bytes = pcmBytes(base64);
      waiting.push(bytes);
      waitingBytes += bytes.length;
      if (piece || writing) return;
      if (waitingBytes >= START_BYTES) void playNext();
      else timer ??= setTimeout(() => void playNext(), START_WAIT_MS);
    },
    /** How loud the reply sounds right now, the loudest 50 ms of the last 0.4 s: what can leak into the microphone. */
    reference() {
      if (!piece) return 0;
      const at = Math.floor(piece.player.currentTime * 20);
      let loudest = 0;
      for (let index = Math.max(0, at - 8); index <= at + 1; index += 1) loudest = Math.max(loudest, piece.loudness[index] ?? 0);
      return loudest;
    },
    playing: () => Boolean(piece) || writing || waitingBytes > 0,
    /** Stops at once; what of the current item was heard, or null when nothing played. */
    stop() {
      generation += 1;
      if (timer) clearTimeout(timer);
      timer = null;
      const current = piece;
      piece = null;
      waiting = [];
      waitingBytes = 0;
      level.current = 0;
      if (!current) return null;
      const heard = heardMs + current.player.currentTime * 1000;
      current.player.pause();
      release(current);
      return itemId ? { itemId, playedMs: heard } : null;
    },
  };
}

export type PcmPlayer = ReturnType<typeof createPcmPlayer>;
