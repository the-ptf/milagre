import { THINKING_CUE, thinkingCueSamples } from "@milagre/shared/voice-turns";

/** Two soft notes when a call connects (rising) or hangs up (falling), made on the spot so no sound file ships. */
export function callChime(kind: "start" | "end") {
  const audio = new AudioContext();
  const notes = kind === "start" ? [587.33, 880] : [659.25, 440];
  const now = audio.currentTime + 0.02;
  notes.forEach((frequency, index) => {
    const at = now + index * 0.13;
    const tone = audio.createOscillator();
    const gain = audio.createGain();
    tone.type = "sine";
    tone.frequency.value = frequency;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(0.16, at + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.32);
    tone.connect(gain).connect(audio.destination);
    tone.start(at);
    tone.stop(at + 0.34);
  });
  window.setTimeout(() => void audio.close().catch(() => {}), 900);
}

let thinkingSamples: Float32Array<ArrayBuffer> | undefined;

/** Loops while the call is thinking; the reply waits out its short fade before it plays. */
export function thinkingChime(signal: AbortSignal) {
  if (signal.aborted) return;
  const samples = (thinkingSamples ??= thinkingCueSamples());
  const audio = new AudioContext();
  const buffer = audio.createBuffer(1, samples.length, THINKING_CUE.rate);
  buffer.copyToChannel(samples, 0);
  const source = audio.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  const gain = audio.createGain();
  source.connect(gain).connect(audio.destination);
  const stop = () => {
    const fade = audio.state === "running" ? THINKING_CUE.fadeSeconds : 0;
    const now = audio.currentTime;
    gain.gain.setValueAtTime(1, now);
    gain.gain.linearRampToValueAtTime(0, now + fade);
    source.stop(now + fade);
    window.setTimeout(() => void audio.close().catch(() => {}), fade * 1000 + 50);
  };
  signal.addEventListener("abort", stop, { once: true });
  source.start();
}
