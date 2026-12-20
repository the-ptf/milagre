import { AudioModule, setAudioModeAsync, setIsAudioActiveAsync } from "expo-audio";
import { FRAME } from "@milagre/shared/voice-turns";
import { holdAudioSession } from "./orchestrator-call-audio";
import { glassesRemote } from "./glasses-remote";
import { createPcmRecorder } from "./voice-stream-recorder";

const IDLE_MODE = { allowsRecording: false, playsInSilentMode: true, interruptionMode: "doNotMix", shouldPlayInBackground: true } as const;
const STREAM_SETTLE_MS = 300;

/**
 * Glasses mode waits as a media app, so the glasses stay on their media link and send temple taps as play/pause. The
 * hands-free link, which opens the glasses' microphone, is only up during a call.
 */
export async function holdGlassesAudio() {
  await setAudioModeAsync(IDLE_MODE);
  await setIsAudioActiveAsync(true);
  return holdAudioSession();
}

/** Keeps the phone's microphone recording to nowhere, so a tap can open the glasses' one while Milagre is in the background. */
export const holdStandbyMic = async () => glassesRemote?.holdMicrophoneAsync();

export async function releaseStandbyMic() {
  await glassesRemote?.releaseMicrophoneAsync();
  await setAudioModeAsync(IDLE_MODE);
}

/** `onLink` runs once the session is on the glasses' hands-free link: opening it stops every sound that was playing. */
export async function openGlassesMic(onFrame: (frame: Float32Array) => void, onLink: () => Promise<void>) {
  await glassesRemote?.openCallLinkAsync();
  await onLink();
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
  if (!(await recorder.started())) {
    recorder.release();
    throw new Error("The microphone didn't open.");
  }
  await glassesRemote?.releaseMicrophoneAsync();
  const close = async () => {
    await recorder.stop().catch(() => {});
    recorder.release();
    await new Promise((resolve) => setTimeout(resolve, STREAM_SETTLE_MS));
  };
  return { close };
}

export type GlassesMic = Awaited<ReturnType<typeof openGlassesMic>>;
