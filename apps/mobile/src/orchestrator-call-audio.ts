import { AudioModule, createAudioPlayer, setAudioModeAsync, setIsAudioActiveAsync, type AudioPlayer } from "expo-audio";
import { Directory, File, Paths } from "expo-file-system";
import { FRAME, THINKING_CUE, speechSentences, thinkingCueSamples } from "@milagre/shared/voice-turns";
import { createPcmRecorder } from "./voice-stream-recorder";

const folder = new Directory(Paths.cache, "orchestrator-call");
let made = 0;

/** A mono 16-bit WAV around raw PCM, for expo-audio to play. */
function wav(pcm: Uint8Array, sampleRate: number) {
  const header = new DataView(new ArrayBuffer(44));
  const text = (at: number, value: string) => [...value].forEach((char, index) => header.setUint8(at + index, char.charCodeAt(0)));
  text(0, "RIFF");
  header.setUint32(4, 36 + pcm.byteLength, true);
  text(8, "WAVEfmt ");
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, sampleRate, true);
  header.setUint32(28, sampleRate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  text(36, "data");
  header.setUint32(40, pcm.byteLength, true);
  const bytes = new Uint8Array(44 + pcm.byteLength);
  bytes.set(new Uint8Array(header.buffer));
  bytes.set(pcm, 44);
  return bytes;
}

export async function soundFile(pcm: Uint8Array, sampleRate: number) {
  if (!folder.exists) folder.create({ intermediates: true });
  const file = new File(folder, `line-${(made += 1)}.wav`);
  if (file.exists) file.delete();
  file.create();
  await file.write(wav(pcm, sampleRate));
  return file;
}

/** The RMS of each 50 ms of a line: the waveform follows it, and the call compares the microphone against it. */
export function envelope(pcm: Int16Array, sampleRate: number) {
  const step = Math.round(sampleRate / 20);
  const out: number[] = [];
  for (let start = 0; start < pcm.length; start += step) {
    let sum = 0;
    const end = Math.min(pcm.length, start + step);
    for (let index = start; index < end; index += 1) sum += ((pcm[index] ?? 0) / 32768) ** 2;
    out.push(Math.sqrt(sum / Math.max(1, end - start)));
  }
  return out;
}

type Line = { audio: string; sampleRate: number };

const DUCKED = 0.25;
/** A line whose playback stops moving for this long (iOS took the audio for a call or Siri) is treated as finished. */
const STALLED_MS = 3000;

/**
 * Plays a reply sentence by sentence as the computer sends each one's speech: every sentence is asked for at once and
 * played after the one before. `finish` says nothing more is coming; `onDone` fires once the last line has played.
 */
export function createPhoneSpeaker({
  synthesize,
  onStart,
  onPlaying,
  onSkipped,
  onDone,
  onIdle,
  onStopped,
  level,
}: {
  synthesize: (line: string) => Promise<Line>;
  onStart: () => void;
  onPlaying?: (offsetMs: number) => void;
  onSkipped?: () => void;
  onDone: () => void;
  onIdle?: () => void;
  onStopped?: () => void;
  level: { current: number };
}) {
  let chain = Promise.resolve();
  let player: AudioPlayer | null = null;
  let finished = false;
  let queued = 0;
  let playing = false;
  let done = false;
  let follow: ReturnType<typeof setInterval> | null = null;
  let lineLoudness: number[] = [];
  let ended: (() => void) | null = null;
  let resumed: (() => void) | null = null;
  /** A paused reply doesn't start its next line until it is resumed or stopped. */
  const whilePaused = () => (speaker.paused && !speaker.stopped ? new Promise<void>((resolve) => (resumed = resolve)) : Promise.resolve());
  /**
   * How loud the line sounds right now, the loudest 50 ms of the last 0.4 s: what can leak back into the microphone,
   * allowing for the speaker-to-mic delay.
   */
  const reference = () => {
    if (!player || speaker.paused || !playing) return 0;
    const at = Math.floor(player.currentTime * 20);
    let loudest = 0;
    for (let index = Math.max(0, at - 8); index <= at + 1; index += 1) loudest = Math.max(loudest, lineLoudness[index] ?? 0);
    return ducked ? loudest * DUCKED : loudest;
  };
  let ducked = false;
  /** Quieter while the call checks whether the user is really talking over the reply, or only bumped the phone. */
  const duck = (on: boolean) => {
    ducked = on;
    if (player) player.volume = on ? DUCKED : 1;
  };
  const speaker = { stopped: false, paused: false, add, finish, stop, pause, resume, reference, duck };

  const settle = () => {
    if (done || speaker.stopped || !finished || queued || playing) return;
    done = true;
    onDone();
  };

  function play(file: File, loudness: number[]) {
    return new Promise<void>((resolve) => {
      if (speaker.stopped) return resolve();
      const next = createAudioPlayer({ uri: file.uri });
      next.volume = ducked ? DUCKED : 1;
      player = next;
      playing = true;
      lineLoudness = loudness;
      const end = () => {
        if (player !== next) return;
        if (follow) clearInterval(follow);
        follow = null;
        ended = null;
        level.current = 0;
        playing = false;
        next.remove();
        if (player === next) player = null;
        resolve();
      };
      ended = end;
      next.addListener("playbackStatusUpdate", (status) => {
        if (status.didJustFinish) end();
      });
      let started = false;
      let heard = -1;
      let movedAt = Date.now();
      follow = setInterval(() => {
        if (!started && next.currentTime > 0) {
          started = true;
          onPlaying?.(-next.currentTime * 1000);
        }
        if (speaker.paused || next.currentTime !== heard) {
          heard = next.currentTime;
          movedAt = Date.now();
        } else if (Date.now() - movedAt > STALLED_MS) {
          onSkipped?.();
          return end();
        }
        if (!speaker.paused) level.current = Math.min(1, (loudness[Math.floor(next.currentTime * 20)] ?? 0) * 6);
      }, 60);
      onStart();
      try {
        next.play();
      } catch {
        onSkipped?.();
        end();
      }
    });
  }

  function add(text: string) {
    for (const line of speechSentences(text)) {
      queued += 1;
      const spoken = synthesize(line).catch(() => null);
      chain = chain.then(async () => {
        const result = await spoken;
        await whilePaused();
        queued -= 1;
        if (speaker.stopped) return;
        try {
          if (!result?.audio) onSkipped?.();
          else {
            const bytes = Uint8Array.from(atob(result.audio), (char) => char.charCodeAt(0));
            const file = await soundFile(bytes, result.sampleRate);
            try {
              await whilePaused();
              await play(file, envelope(new Int16Array(bytes.buffer, 0, bytes.byteLength >> 1), result.sampleRate));
            } finally {
              if (file.exists) file.delete();
            }
          }
        } catch {
          onSkipped?.();
        }
        settle();
        if (!done && !speaker.stopped && !queued) onIdle?.();
      });
    }
  }

  function finish() {
    finished = true;
    void chain.then(settle);
  }

  function pause() {
    speaker.paused = true;
    player?.pause();
  }

  function resume() {
    speaker.paused = false;
    player?.play();
    resumed?.();
    resumed = null;
  }

  function stop() {
    speaker.stopped = true;
    onStopped?.();
    player?.pause();
    if (ended) ended();
    else player?.remove();
    player = null;
    level.current = 0;
    resumed?.();
    resumed = null;
  }

  return speaker;
}

export type PhoneSpeaker = ReturnType<typeof createPhoneSpeaker>;

/** The microphone for a whole call, cut into Silero-sized 512-sample frames at 16 kHz. */
export async function openCallMic(onFrame: (frame: Float32Array) => void) {
  await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true, interruptionMode: "doNotMix", shouldPlayInBackground: false });
  await setIsAudioActiveAsync(true);
  let rest = new Float32Array(0);
  const recorder = createPcmRecorder(
    (pcm) => {
      const joined = new Float32Array(rest.length + pcm.length);
      joined.set(rest);
      for (let index = 0; index < pcm.length; index += 1) joined[rest.length + index] = (pcm[index] ?? 0) / 32768;
      let offset = 0;
      for (; offset + FRAME <= joined.length; offset += FRAME) onFrame(joined.slice(offset, offset + FRAME));
      rest = joined.slice(offset);
    },
    () => new AudioModule.AudioStream({ sampleRate: 16_000, channels: 1, encoding: "float32", voiceCall: true }),
  );
  try {
    await recorder.prepareToRecordAsync();
  } catch (cause) {
    recorder.release();
    await setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    await setIsAudioActiveAsync(false).catch(() => {});
    throw cause;
  }
  recorder.record({ forDuration: 60 * 60 });
  /** `keepSession` leaves the audio session alone, for a stray mic closed while another call's mic uses it. */
  const close = async ({ keepSession = false }: { keepSession?: boolean } = {}) => {
    await recorder.stop().catch(() => {});
    recorder.release();
    if (keepSession) return;
    await setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    await setIsAudioActiveAsync(false).catch(() => {});
  };
  return { close };
}

let chimes: Partial<Record<"tap" | "start" | "end", File>> = {};

/** Two soft notes when a call connects (rising) or hangs up (falling), written once as a little WAV. Resolves once played. */
const CHIME_NOTES = { tap: [880], start: [587.33, 880], end: [659.25, 440] } as const;

export async function playCallChime(kind: keyof typeof CHIME_NOTES) {
  if (!chimes[kind]?.exists) {
    const rate = 24_000;
    const notes = CHIME_NOTES[kind];
    const pcm = new Int16Array(Math.round(rate * (kind === "tap" ? 0.2 : 0.48)));
    notes.forEach((frequency, note) => {
      const from = Math.round(note * 0.13 * rate);
      for (let index = 0; index < Math.round(0.32 * rate) && from + index < pcm.length; index += 1) {
        const t = index / rate;
        const gain = t < 0.015 ? t / 0.015 : Math.exp(-(t - 0.015) * 14);
        pcm[from + index] = (pcm[from + index] ?? 0) + Math.round(Math.sin(2 * Math.PI * frequency * t) * gain * 0.16 * 32767);
      }
    });
    chimes = { ...chimes, [kind]: await soundFile(new Uint8Array(pcm.buffer), rate) };
  }
  const file = chimes[kind];
  if (file) await playChimeFile(file);
}

async function playChimeFile(file: File) {
  const player = createAudioPlayer({ uri: file.uri });
  try {
    await new Promise<void>((resolve) => {
      const done = setTimeout(resolve, 900);
      player.addListener("playbackStatusUpdate", (status) => {
        if (!status.didJustFinish) return;
        clearTimeout(done);
        resolve();
      });
      player.play();
    });
  } finally {
    player.remove();
  }
}

let thinkingFile: File | null = null;

/** The native player loops one cached WAV until the call leaves its thinking phase. */
export async function playThinkingCue(signal: AbortSignal) {
  if (!thinkingFile?.exists) {
    const samples = thinkingCueSamples(THINKING_CUE.rate);
    const pcm = Int16Array.from(samples, (value) => Math.round(value * 32767));
    thinkingFile = await soundFile(new Uint8Array(pcm.buffer), THINKING_CUE.rate);
  }
  if (signal.aborted) return;
  const player = createAudioPlayer({ uri: thinkingFile.uri });
  const stop = () => {
    player.pause();
    player.remove();
  };
  try {
    player.loop = true;
    player.play();
    signal.addEventListener("abort", stop, { once: true });
  } catch (error) {
    stop();
    throw error;
  }
}

let silenceFile: File | null = null;

/**
 * expo-audio deactivates the shared audio session 100 ms after any of its players finishes or a stream stops, unless
 * one of its players is still playing. Deactivating stops every other player and drops the Bluetooth route. A silent
 * loop holds the session until the returned release is called.
 */
export async function holdAudioSession() {
  if (!silenceFile?.exists) silenceFile = await soundFile(new Uint8Array(16_000), 8_000);
  const player = createAudioPlayer({ uri: silenceFile.uri }, { keepAudioSessionActive: true });
  player.loop = true;
  player.volume = 0;
  player.play();
  return () => {
    player.pause();
    player.remove();
  };
}

export type CallMic = Awaited<ReturnType<typeof openCallMic>>;
