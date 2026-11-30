/** Bochecha's voice comes from the host, as base64 16-bit PCM; Web Audio wants floats. */
export async function speakLine(text: string, options: { en?: string; pt?: string; language?: "en" | "pt"; speed?: number }) {
  const { audio, sampleRate } = await window.milagre.speakLine(text, options);
  const bytes = Uint8Array.from(atob(audio), (char) => char.charCodeAt(0));
  const pcm = new Int16Array(bytes.buffer, 0, bytes.byteLength >> 1);
  return { audio: Float32Array.from(pcm, (value) => value / 32768), sampleRate };
}
