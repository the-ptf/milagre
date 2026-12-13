import { AudioModule, setAudioModeAsync, setIsAudioActiveAsync } from "expo-audio";
import { FRAME } from "@milagre/shared/voice-turns";
import { createPcmRecorder } from "./voice-stream-recorder";

export async function setGlassesAudioMode() {
  await setAudioModeAsync({
    allowsRecording: true,
    playsInSilentMode: true,
    interruptionMode: "doNotMix",
    shouldPlayInBackground: true,
  });
  await setIsAudioActiveAsync(true);
}

export async function openGlassesMic(onFrame: (frame: Float32Array) => void) {
  await setGlassesAudioMode();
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
    throw cause;
  }
  recorder.record({ forDuration: 60 * 60 });
  const close = async () => {
    await recorder.stop().catch(() => {});
    recorder.release();
  };
  return { close };
}

export type GlassesMic = Awaited<ReturnType<typeof openGlassesMic>>;
