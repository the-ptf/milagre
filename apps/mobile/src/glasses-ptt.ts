import type { GlassesProblem } from "@milagre/shared/glasses-mode";

export type GlassesPttPhase = "idle" | "opening" | "listening" | "working";

export type GlassesPttSteps = {
  now: () => number;
  ready: () => boolean;
  ownAudioAt: () => number;
  speaking: () => boolean;
  stopSpeaking: () => void;
  chime: (kind: "tap" | "start" | "end") => Promise<void>;
  openMic: () => Promise<void>;
  closeMic: () => Promise<void>;
  listenAgain: () => void;
  /** Plays the thinking sound until the returned function is called or an answer starts. */
  think: () => () => void;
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
export const ECHO_MS = 800;
/** One second at 16 kHz: a turn this long that transcribes to nothing was speech Whisper lost, not a cough. */
const HEARD_SAMPLES = 16_000;
const MIC_FAILED = "The microphone didn't open.";

const reason = (cause: unknown) => (cause instanceof Error && cause.message ? cause.message : "");

/**
 * A call with Angelo from the glasses: one temple tap starts it, each pause in speech sends what was said and the answer
 * is spoken, and the next tap hangs up. The microphone stays open for the whole call.
 */
export function createGlassesPtt(steps: GlassesPttSteps) {
  let phase: GlassesPttPhase = "idle";
  let lastPress = Number.NEGATIVE_INFINITY;
  let generation = 0;
  let silence: (() => void) | null = null;
  const alive = (run: number) => run === generation;

  const move = (next: GlassesPttPhase) => {
    if (phase === next) return;
    phase = next;
    steps.onPhase(next);
  };

  const start = async () => {
    const run = (generation += 1);
    move("opening");
    await steps.chime("tap").catch(() => {});
    try {
      await steps.openMic();
    } catch (cause) {
      if (!alive(run)) return;
      move("idle");
      steps.onError(reason(cause) || MIC_FAILED);
      await steps.apologize("no-microphone").catch(() => {});
      return;
    }
    if (!alive(run)) {
      await steps.closeMic().catch(() => {});
      return;
    }
    await steps.chime("start").catch(() => {});
    if (!alive(run)) return;
    steps.listenAgain();
    move("listening");
  };

  const hangUp = async () => {
    generation += 1;
    silence?.();
    if (steps.speaking()) steps.stopSpeaking();
    move("idle");
    await steps.chime("end").catch(() => {});
    await steps.closeMic().catch(() => {});
  };

  const answer = async (run: number, audio: Float32Array) => {
    if (!audio.length) return;
    let said: string;
    try {
      said = (await steps.transcribe(audio)).trim();
    } catch {
      if (alive(run)) await steps.apologize("not-understood");
      return;
    }
    if (!alive(run)) return;
    if (!said) {
      if (audio.length >= HEARD_SAMPLES) await steps.apologize("not-understood");
      return;
    }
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
    const stopThinking = audio.length ? steps.think() : null;
    silence = stopThinking;
    await answer(run, audio).catch(() => {});
    stopThinking?.();
    if (!alive(run)) return;
    steps.listenAgain();
    move("listening");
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
      if (phase === "idle") {
        if (steps.speaking()) steps.stopSpeaking();
        void start();
        return;
      }
      void hangUp();
    },
    end(audio: Float32Array) {
      return end(audio);
    },
    reset() {
      generation += 1;
      silence?.();
      const wasOpen = phase !== "idle";
      move("idle");
      if (wasOpen) void steps.closeMic().catch(() => {});
    },
  };
}
