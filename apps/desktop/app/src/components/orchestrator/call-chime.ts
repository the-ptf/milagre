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
