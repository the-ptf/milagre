export type GlassesPttPhase = "idle" | "opening" | "listening" | "ending";

export type GlassesPttSteps = {
  now: () => number;
  ready: () => boolean;
  speaking: () => boolean;
  chime: (kind: "start" | "end") => Promise<void>;
  prompt: () => Promise<void>;
  openMic: () => Promise<void>;
  closeMic: () => Promise<void>;
  heardSoFar: () => Float32Array;
  finish: (audio: Float32Array) => Promise<void>;
  onPhase: (phase: GlassesPttPhase) => void;
  onError: (message: string) => void;
};

export const REPEAT_MS = 600;
const MIC_FAILED = "The microphone didn't open.";

export function createGlassesPtt(steps: GlassesPttSteps) {
  let phase: GlassesPttPhase = "idle";
  let lastPress = Number.NEGATIVE_INFINITY;
  let generation = 0;

  const move = (next: GlassesPttPhase) => {
    if (phase === next) return;
    phase = next;
    steps.onPhase(next);
  };

  const open = async () => {
    const run = (generation += 1);
    move("opening");
    await steps.chime("start").catch(() => {});
    if (run !== generation) return;
    await steps.prompt().catch(() => {});
    if (run !== generation) return;
    try {
      await steps.openMic();
    } catch (cause) {
      if (run !== generation) return;
      move("idle");
      steps.onError(cause instanceof Error && cause.message ? cause.message : MIC_FAILED);
      return;
    }
    if (run !== generation) {
      await steps.closeMic().catch(() => {});
      return;
    }
    move("listening");
  };

  const end = async (audio: Float32Array) => {
    if (phase !== "listening") return;
    const run = generation;
    move("ending");
    await steps.closeMic().catch(() => {});
    await steps.chime("end").catch(() => {});
    try {
      if (run === generation) await steps.finish(audio);
    } catch (cause) {
      if (run === generation && cause instanceof Error && cause.message) steps.onError(cause.message);
    } finally {
      if (run === generation) move("idle");
    }
  };

  return {
    get phase() {
      return phase;
    },
    press() {
      const at = steps.now();
      if (at - lastPress < REPEAT_MS) return;
      lastPress = at;
      if (!steps.ready()) return;
      if (phase === "listening") {
        void end(steps.heardSoFar());
        return;
      }
      if (phase !== "idle" || steps.speaking()) return;
      void open();
    },
    end(audio: Float32Array) {
      return end(audio);
    },
    reset() {
      generation += 1;
      const wasOpen = phase === "listening" || phase === "opening";
      move("idle");
      if (wasOpen) void steps.closeMic().catch(() => {});
    },
  };
}
