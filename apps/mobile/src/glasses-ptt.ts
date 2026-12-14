import type { GlassesProblem } from "@milagre/shared/glasses-mode";

export type GlassesPttPhase = "idle" | "opening" | "listening" | "working";

export type GlassesPttSteps = {
  now: () => number;
  ready: () => boolean;
  ownAudioAt: () => number;
  speaking: () => boolean;
  stopSpeaking: () => void;
  chime: (kind: "start" | "end") => Promise<void>;
  prompt: () => Promise<void>;
  openMic: () => Promise<void>;
  closeMic: () => Promise<void>;
  heardSoFar: () => Float32Array;
  transcribe: (audio: Float32Array) => Promise<string>;
  respond: (text: string) => Promise<void>;
  apologize: (problem: GlassesProblem) => Promise<void>;
  onPhase: (phase: GlassesPttPhase) => void;
  onError: (message: string) => void;
};

export const REPEAT_MS = 600;
/**
 * iOS and Bluetooth glasses answer our own chimes, spoken lines and microphone route changes with play/pause commands
 * that look exactly like a temple tap, so a command this soon after our audio started or stopped is not a tap.
 */
export const ECHO_MS = 1500;
const MIC_FAILED = "The microphone didn't open.";

const reason = (cause: unknown) => (cause instanceof Error && cause.message ? cause.message : "");

export function createGlassesPtt(steps: GlassesPttSteps) {
  let phase: GlassesPttPhase = "idle";
  let lastPress = Number.NEGATIVE_INFINITY;
  let generation = 0;
  const alive = (run: number) => run === generation;

  const move = (next: GlassesPttPhase) => {
    if (phase === next) return;
    phase = next;
    steps.onPhase(next);
  };

  const open = async () => {
    const run = (generation += 1);
    move("opening");
    await steps.chime("start").catch(() => {});
    if (!alive(run)) return;
    await steps.prompt().catch(() => {});
    if (!alive(run)) return;
    try {
      await steps.openMic();
    } catch (cause) {
      if (!alive(run)) return;
      move("idle");
      steps.onError(reason(cause) || MIC_FAILED);
      return;
    }
    if (!alive(run)) {
      await steps.closeMic().catch(() => {});
      return;
    }
    move("listening");
  };

  const answer = async (run: number, audio: Float32Array) => {
    if (!audio.length) return steps.apologize("not-heard");
    let said: string;
    try {
      said = (await steps.transcribe(audio)).trim();
    } catch {
      if (alive(run)) await steps.apologize("not-understood");
      return;
    }
    if (!alive(run)) return;
    if (!said) return steps.apologize("not-heard");
    try {
      await steps.respond(said);
    } catch (cause) {
      if (!alive(run)) return;
      if (reason(cause)) steps.onError(reason(cause));
      await steps.apologize("not-sent");
    }
  };

  const end = async (audio: Float32Array) => {
    if (phase !== "listening") return;
    const run = generation;
    move("working");
    await steps.closeMic().catch(() => {});
    await steps.chime("end").catch(() => {});
    if (alive(run)) await answer(run, audio).catch(() => {});
    if (alive(run)) move("idle");
  };

  return {
    get phase() {
      return phase;
    },
    press() {
      const at = steps.now();
      if (at - lastPress < REPEAT_MS || at - steps.ownAudioAt() < ECHO_MS) return;
      lastPress = at;
      if (!steps.ready() || phase === "opening") return;
      if (phase === "listening") {
        void end(steps.heardSoFar());
        return;
      }
      if (steps.speaking()) {
        steps.stopSpeaking();
        void open();
        return;
      }
      if (phase === "idle") void open();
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
