import type { GlassesLanguage } from "@milagre/shared/glasses-mode";

export type GlassesPhase = "off" | "starting" | "ready" | "failed";

export type GlassesSessionState = { phase: GlassesPhase; error: string };

type Releasable = { release(): Promise<void> | void };

export type GlassesSessionSteps<Vad extends Releasable> = {
  microphoneAllowed: () => Promise<boolean>;
  prepareSpeech: (language: GlassesLanguage) => Promise<string>;
  createVad: () => Promise<Vad | null>;
  prepareVoice: () => Promise<void>;
  startRemote: () => Promise<void>;
  stopRemote: () => Promise<void>;
  setAudioMode: () => Promise<void>;
  keepAwake: (on: boolean) => void;
  onReady: (session: { speechModel: string; vad: Vad | null; language: GlassesLanguage }) => void;
  onEnd: () => void;
  onState: (state: GlassesSessionState) => void;
};

export type GlassesSessionPlan = { key: string; language: GlassesLanguage } | null;

export function glassesSessionPlan(input: {
  enabled: boolean;
  orchestratorOn: boolean;
  hostId: string | null;
  language: GlassesLanguage | null;
}): GlassesSessionPlan {
  if (!input.enabled || !input.orchestratorOn || !input.hostId || !input.language) return null;
  return { key: `${input.hostId}|${input.language}`, language: input.language };
}

export const MICROPHONE_BLOCKED = "Allow the microphone in Settings to use glasses mode.";
const START_FAILED = "Glasses mode didn't start.";

export function createGlassesSession<Vad extends Releasable>(steps: GlassesSessionSteps<Vad>) {
  let key: string | null = null;
  let generation = 0;
  let chain: Promise<void> = Promise.resolve();
  let vad: Vad | null = null;
  let remote = false;
  let awake = false;

  const report = (state: GlassesSessionState) => steps.onState(state);

  const close = async () => {
    if (remote) {
      remote = false;
      await steps.stopRemote().catch(() => {});
    }
    const current = vad;
    vad = null;
    await current?.release();
    if (awake) {
      awake = false;
      steps.keepAwake(false);
    }
  };

  const open = async (run: number, language: GlassesLanguage) => {
    const alive = () => run === generation;
    report({ phase: "starting", error: "" });
    try {
      if (!(await steps.microphoneAllowed())) throw new Error(MICROPHONE_BLOCKED);
      if (!alive()) return;
      const speechModel = await steps.prepareSpeech(language);
      if (!alive()) return;
      const created = await steps.createVad();
      if (!alive()) {
        await created?.release();
        return;
      }
      vad = created;
      await steps.prepareVoice();
      if (!alive()) return;
      remote = true;
      await steps.startRemote();
      if (!alive()) return;
      await steps.setAudioMode();
      if (!alive()) return;
      awake = true;
      steps.keepAwake(true);
      steps.onReady({ speechModel, vad, language });
      report({ phase: "ready", error: "" });
    } catch (cause) {
      if (!alive()) return;
      await close();
      report({ phase: "failed", error: cause instanceof Error && cause.message ? cause.message : START_FAILED });
    }
  };

  return {
    sync(plan: GlassesSessionPlan) {
      const next = plan?.key ?? null;
      if (next === key) return chain;
      key = next;
      const run = (generation += 1);
      steps.onEnd();
      chain = chain
        .then(close)
        .then(() => {
          if (run !== generation) return;
          if (plan) return open(run, plan.language);
          return report({ phase: "off", error: "" });
        })
        .catch(() => {});
      return chain;
    },
  };
}
