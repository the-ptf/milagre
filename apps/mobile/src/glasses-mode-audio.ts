import { AudioModule, setAudioModeAsync, setIsAudioActiveAsync } from "expo-audio";
import { FRAME } from "@milagre/shared/voice-turns";
import { holdAudioSession } from "./orchestrator-call-audio";
import { createPcmRecorder } from "./voice-stream-recorder";

const IDLE_MODE = { allowsRecording: false, playsInSilentMode: true, interruptionMode: "doNotMix", shouldPlayInBackground: true } as const;
const LISTENING_MODE = { ...IDLE_MODE, allowsRecording: true } as const;

/**
 * Glasses mode waits as a media app: playback only, so the glasses stay on their media link and send temple taps as
 * play/pause. The hands-free link, which opens the glasses' microphone, is only up while a turn listens.
 */
export async function holdGlassesAudio() {
  await setAudioModeAsync(IDLE_MODE);
  await setIsAudioActiveAsync(true);
  return holdAudioSession();
}

export async function openGlassesMic(onFrame: (frame: Float32Array) => void) {
  await setAudioModeAsync(LISTENING_MODE);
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
    await setAudioModeAsync(IDLE_MODE).catch(() => {});
    throw cause;
  }
  recorder.record({ forDuration: 60 * 60 });
  const close = async () => {
    await recorder.stop().catch(() => {});
    recorder.release();
    await setAudioModeAsync(IDLE_MODE).catch(() => {});
  };
  return { close };
}

export type GlassesMic = Awaited<ReturnType<typeof openGlassesMic>>;
