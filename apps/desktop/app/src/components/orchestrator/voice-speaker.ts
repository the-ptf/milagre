import { speechSentences as sentences } from "@milagre/shared/voice-turns";

type Spoken = { audio: Float32Array; sampleRate: number };

export type Speaker = ReturnType<typeof createSpeaker>;

/**
 * Speaks text as it arrives: every sentence handed to `add` is synthesized at once and played right after the one
 * before, so the first words sound while the rest of the reply is still being written. `finish` says nothing more is
 * coming; `onStart` runs before each sentence is scheduled and returns how many seconds to hold it; `onDone` fires once the last sentence has played, `onIdle` when it runs out of sentences before that.
 * `level` follows the voice, 0–1, for the waveform.
 */
export function createSpeaker({
  synthesize,
  onStart,
  onDone,
  onIdle,
  level,
}: {
  synthesize: (line: string) => Promise<Spoken>;
  onStart: () => number;
  onDone: () => void;
  onIdle?: () => void;
  level: { current: number };
}) {
  const audio = new AudioContext();
  const analyser = audio.createAnalyser();
  analyser.fftSize = 1024;
  analyser.connect(audio.destination);
  const samples = new Float32Array(analyser.fftSize);
  let chain = Promise.resolve();
  let at = 0;
  let playing = 0;
  let queued = 0;
  let finished = false;
  let done = false;
  const speaker = { audio, stopped: false, paused: false, add, finish, stop };

  const settle = () => {
    if (done || speaker.stopped || !finished || queued || playing) return;
    done = true;
    onDone();
  };

  const follow = () => {
    if (speaker.stopped) return;
    if (!speaker.paused) {
      analyser.getFloatTimeDomainData(samples);
      level.current = Math.min(1, Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length) * 6);
    }
    requestAnimationFrame(follow);
  };
  requestAnimationFrame(follow);

  function add(text: string) {
    for (const line of sentences(text)) {
      queued += 1;
      const made = synthesize(line).catch(() => null);
      chain = chain.then(async () => {
        const spoken = await made;
        queued -= 1;
        if (speaker.stopped) return;
        if (spoken?.audio.length) {
          const buffer = audio.createBuffer(1, spoken.audio.length, spoken.sampleRate);
          buffer.copyToChannel(new Float32Array(spoken.audio), 0);
          const source = audio.createBufferSource();
          source.buffer = buffer;
          source.connect(analyser);
          playing += 1;
          source.addEventListener(
            "ended",
            () => {
              playing -= 1;
              settle();
              if (!done && !speaker.stopped && !queued && !playing) onIdle?.();
            },
            { once: true },
          );
          at = Math.max(at, audio.currentTime + onStart());
          source.start(at);
          at += buffer.duration;
        }
        settle();
      });
    }
  }

  function finish() {
    finished = true;
    void chain.then(settle);
  }

  function stop() {
    speaker.stopped = true;
    void audio.close().catch(() => {});
  }

  return speaker;
}
