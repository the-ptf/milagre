import { requireOptionalNativeModule } from "expo-modules-core";

/** `modules/parakeet`: FluidAudio on Core ML on an iPhone, sherpa-onnx on Android. `pcm` is 16 kHz mono 16-bit PCM. */
type ParakeetModule = {
  load(directory: string): Promise<void>;
  transcribe(pcm: Uint8Array): Promise<string>;
  unload(): Promise<void>;
};

const native = requireOptionalNativeModule<ParakeetModule>("MilagreParakeet");

export const parakeetAvailable = native !== null;

export async function openParakeet(directory: string) {
  if (!native) throw new Error("This build of Milagre can't run Parakeet. Update Milagre or pick a Whisper model.");
  await native.load(directory);
  return {
    transcribe: (audio: ArrayBuffer) => native.transcribe(new Uint8Array(audio)),
    release: () => native.unload(),
  };
}
