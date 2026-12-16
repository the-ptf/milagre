import { AppState } from "react-native";
import { CALL_LANGUAGES } from "@milagre/shared/orchestrator-voice";
import { spokenGlassesProblem, type GlassesLanguage } from "@milagre/shared/glasses-mode";
import { snapCallTerms } from "@milagre/shared/dictation";
import { createLoudnessSpeech, createTurnTracker, onlyFiller, pcm16 } from "@milagre/shared/voice-turns";
import { createPhoneSpeaker, holdAudioSession, playCallChime, playThinkingCue, type PhoneSpeaker } from "./orchestrator-call-audio";
import { createPhoneSilero, type PhoneSilero } from "./orchestrator-call-vad";
import { holdGlassesAudio, holdStandbyMic, openGlassesMic, releaseStandbyMic, type GlassesMic } from "./glasses-mode-audio";
import { glassesRemote } from "./glasses-remote";
import { createGlassesPtt, type GlassesPttPhase } from "./glasses-ptt";
import { createGlassesStandby } from "./glasses-standby";
import { createGlassesSession, MICROPHONE_BLOCKED, type GlassesSessionPlan, type GlassesSessionState } from "./glasses-session-lifecycle";
import { askForMicrophone } from "./voice-recorder";
import { fetchSpeechModel, getTranscriber } from "./voice-models";
import { readDictationModel } from "./hosts-native";
import type { Client } from "./client";

const TURN_SILENCE_MS = 500;
const NO_SPEECH_MS = 8000;
/** About 0.8 s of samples that are all exactly zero: the input died on a route change. A quiet room is never this silent. */
const DEAD_MIC_FRAMES = 25;
const REVIVE_SETTLE_MS = 500;
/** The route changes of a reopened microphone send play/pause commands for about a second afterwards. */
const REVIVE_GUARD_MS = 1500;
const MAX_REVIVES = 2;
export const OPEN_MILAGRE = "Open Milagre to use your glasses again.";
const TITLE = "Milagre";
const IDLE_LABEL = "Glasses mode";
const LISTENING_LABEL = "Listening";

export type GlassesVoices = { en: string; pt: string; speed: number; language: GlassesLanguage };

type Line = { audio: string; sampleRate: number };

export type GlassesContext = {
  client: Client | null;
  voices: GlassesVoices | null;
  terms: readonly string[];
  heard: (text: string) => Promise<void>;
};

const whisperLanguage = (language: GlassesLanguage) => CALL_LANGUAGES.find((entry) => entry.value === language)?.whisper ?? "en";

const trace = (message: string) => glassesRemote?.trace(message);

const traced = ({ onPtt, onError }: { onPtt: (phase: GlassesPttPhase) => void; onError: (message: string) => void }) => ({
  onPhase: (phase: GlassesPttPhase) => {
    trace(`call ${phase}`);
    onPtt(phase);
  },
  onError: (message: string) => {
    trace(`problem: ${message}`);
    onError(message);
  },
});

function createThinkingCue(touch: () => void) {
  let current: AbortController | null = null;
  const stop = () => current?.abort();
  const start = () => {
    stop();
    const cue = new AbortController();
    current = cue;
    touch();
    cue.signal.addEventListener("abort", touch, { once: true });
    void playThinkingCue(cue.signal).catch(() => {});
    return () => cue.abort();
  };
  return { start, stop };
}

async function transcribeTurn(audio: Float32Array, options: { language: string; terms: string[]; model: string }) {
  const transcriber = getTranscriber();
  if (!transcriber) throw new Error("Speech recognition isn't available on this phone.");
  const said = snapCallTerms((await transcriber.transcribe(pcm16(audio), options)).trim(), options.terms);
  return onlyFiller(said) ? "" : said;
}

/** The sound that holds the audio session. A new one starts before the old one ends, so the session is never let go. */
function createSessionHold() {
  let release: (() => void) | null = null;
  const end = () => {
    release?.();
    release = null;
  };
  const replace = async (hold: () => Promise<() => void>) => {
    const next = await hold();
    end();
    release = next;
  };
  return { end, replace };
}

function trackOwnAudio() {
  let at = Number.NEGATIVE_INFINITY;
  const touch = () => {
    at = Date.now();
  };
  const ownAudio = async (play: () => Promise<void>) => {
    touch();
    try {
      await play();
    } finally {
      touch();
    }
  };
  return { touch, ownAudio, touchedAt: () => at };
}

const createPhoneStandby = (ownAudio: (play: () => Promise<void>) => Promise<void>) =>
  createGlassesStandby(
    {
      hold: () => ownAudio(holdStandbyMic),
      release: () => ownAudio(releaseStandbyMic),
      setTimer: (run, ms) => setTimeout(run, ms),
      clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
    },
    { active: AppState.currentState === "active", limitMs: null },
  );

export function createGlassesEngine(input: {
  onSession: (state: GlassesSessionState) => void;
  onPtt: (phase: GlassesPttPhase) => void;
  onError: (message: string) => void;
}) {
  let shared: GlassesContext = { client: null, voices: null, terms: [], heard: async () => {} };
  const context = () => shared;
  const tracker = createTurnTracker({ maxSilenceMs: TURN_SILENCE_MS });
  const loudness = createLoudnessSpeech();
  const level = { current: 0 };
  let mic: GlassesMic | null = null;
  const sessionHold = createSessionHold();
  let speaker: { playback: PhoneSpeaker; done: (played: boolean) => void } | null = null;
  let ready = false;
  let vad: PhoneSilero | null = null;
  let speechModel = "";
  let language: GlassesLanguage = "en";
  let quiet: ReturnType<typeof setTimeout> | null = null;
  let loudest = 0;
  const cue = createThinkingCue(() => touch());
  const { touch, ownAudio, touchedAt } = trackOwnAudio();
  const standby = createPhoneStandby(ownAudio);

  const nowPlaying = (label: string, rate: number) => {
    touch();
    void glassesRemote?.updateNowPlayingAsync(TITLE, label, rate).catch(() => {});
  };

  const synthesize = (line: string): Promise<Line> => {
    const { client, voices } = context();
    if (!client || !voices) return Promise.reject(new Error("No computer"));
    return client.call<Line>("voice:synthesize", [line, voices]);
  };

  const warm = (channel: string, ...args: unknown[]) =>
    void context()
      .client?.call(channel, args)
      .catch(() => {});

  const clearQuiet = () => {
    if (quiet) clearTimeout(quiet);
    quiet = null;
  };

  const armQuiet = () => {
    clearQuiet();
    loudest = 0;
    quiet = setTimeout(() => {
      trace(`no speech, loudest ${loudest.toFixed(5)}`);
      void ptt.end(new Float32Array(0));
    }, NO_SPEECH_MS);
  };

  const stopMic = async () => {
    clearQuiet();
    const current = mic;
    mic = null;
    if (!current) return;
    await standby.callEnded();
    await ownAudio(() => current.close().catch(() => {}));
    nowPlaying(IDLE_LABEL, 0);
  };

  const stopSpeaker = () => {
    const current = speaker;
    speaker = null;
    if (!current) return;
    touch();
    current.playback.stop();
    current.done(false);
  };

  /** Resolves once the line is over: true when all of it played, false when it was skipped, cut short or never started. */
  const speak = async (line: string): Promise<boolean> => {
    const { client, voices } = context();
    if (!ready || !client || !voices || !line.trim()) return false;
    stopSpeaker();
    touch();
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (played: boolean) => {
        if (settled) return;
        settled = true;
        touch();
        if (speaker?.done === done) speaker = null;
        resolve(played);
      };
      const started = () => {
        cue.stop();
        touch();
      };
      let skipped = false;
      const onSkipped = () => void (skipped = true);
      const playback = createPhoneSpeaker({ synthesize, onStart: started, onDone: () => done(!skipped), onSkipped, level });
      speaker = { playback, done };
      playback.add(line);
      playback.finish();
    });
  };

  const transcribe = (audio: Float32Array) => {
    tracker.reset();
    return transcribeTurn(audio, { language: whisperLanguage(language), terms: [...context().terms], model: speechModel });
  };

  const chime = (kind: "tap" | "start" | "end") => ownAudio(() => playCallChime(kind));

  const ptt = createGlassesPtt({
    now: () => Date.now(),
    ready: () => ready,
    ownAudioAt: () => (reviving || Date.now() - revivedAt < REVIVE_GUARD_MS ? Date.now() : touchedAt()),
    speaking: () => !!speaker,
    stopSpeaking: stopSpeaker,
    chime,
    think: cue.start,
    openMic: async () => {
      if (!(await askForMicrophone()).granted) throw new Error(MICROPHONE_BLOCKED);
      if (!standby.canListen) throw new Error(OPEN_MILAGRE);
      void getTranscriber()
        .prepare(whisperLanguage(language), speechModel)
        .catch(() => {});
      warm("voice:prepare");
      await standby.callStarted();
      touch();
      try {
        mic = await openGlassesMic(onFrame, () => sessionHold.replace(holdAudioSession));
      } catch (cause) {
        await standby.callEnded();
        throw cause;
      }
      touch();
      nowPlaying(LISTENING_LABEL, 1);
    },
    closeMic: stopMic,
    listenAgain: () => {
      revives = 0;
      tracker.reset();
      armQuiet();
    },
    transcribe,
    respond: (text) => context().heard(text),
    apologize: async (problem) => void (await speak(spokenGlassesProblem(problem, language))),
    ...traced(input),
  });

  let deadFrames = 0;
  let revives = 0;
  let reviving = false;
  let revivedAt = Number.NEGATIVE_INFINITY;
  const reviveMic = async () => {
    reviving = true;
    const current = mic;
    mic = null;
    try {
      if (current) await ownAudio(() => current.close().catch(() => {}));
      await new Promise((resolve) => setTimeout(resolve, REVIVE_SETTLE_MS));
      if (ptt.phase !== "listening") return;
      touch();
      const reopened = await openGlassesMic(onFrame, () => sessionHold.replace(holdAudioSession));
      touch();
      if (ptt.phase !== "listening") {
        await reopened.close().catch(() => {});
        return;
      }
      mic = reopened;
      tracker.reset();
      armQuiet();
    } finally {
      deadFrames = 0;
      revivedAt = Date.now();
      reviving = false;
    }
  };

  function onFrame(frame: Float32Array) {
    if (ptt.phase !== "listening" || reviving) return;
    deadFrames = frame.some((sample) => sample !== 0) ? 0 : deadFrames + 1;
    if (deadFrames >= DEAD_MIC_FRAMES && revives < MAX_REVIVES) {
      revives += 1;
      trace("the microphone is silent, opening it again");
      void reviveMic().catch(() => {});
      return;
    }
    const loud = loudness(frame);
    loudest = Math.max(loudest, loud.power);
    const chance = vad ? vad.feed(frame) : loud.chance;
    const event = tracker.feed(frame, chance);
    if (event?.type === "start") {
      clearQuiet();
      warm("orchestrator:call:warm", { voices: context().voices });
    }
    if (event?.type === "misfire") armQuiet();
    if (event?.type === "timeout") {
      trace(`heard ${(event.audio.length / 16_000).toFixed(1)} s, loudest ${loudest.toFixed(5)}`);
      void ptt.end(event.audio);
    }
  }

  const lifecycle = createGlassesSession<PhoneSilero>({
    microphoneAllowed: async () => (await askForMicrophone()).granted,
    prepareSpeech: async (next) => {
      const transcriber = getTranscriber();
      if (!transcriber) throw new Error("Speech recognition isn't available on this phone.");
      const model = await readDictationModel();
      if (transcriber.missingModel(whisperLanguage(next), model)) await fetchSpeechModel(model);
      await transcriber.prepare(whisperLanguage(next), model);
      return model;
    },
    createVad: () => createPhoneSilero().catch(() => null),
    prepareVoice: async () => {
      const { client } = context();
      if (!client) throw new Error("Connect to a computer to use glasses mode.");
      await client.call("voice:prepare", []);
    },
    startRemote: async () => {
      const remote = glassesRemote;
      if (!remote) throw new Error("This build of Milagre can't use glasses mode.");
      await ownAudio(() => remote.startSessionAsync(TITLE, IDLE_LABEL));
    },
    stopRemote: async () => {
      standby.stop();
      sessionHold.end();
      await glassesRemote?.stopSessionAsync();
    },
    setAudioMode: () =>
      ownAudio(async () => {
        sessionHold.end();
        await sessionHold.replace(holdGlassesAudio);
        await standby.start();
      }),
    onReady: (session) => {
      speechModel = session.speechModel;
      vad = session.vad;
      language = session.language;
      ready = true;
    },
    onEnd: () => {
      ready = false;
      vad = null;
      ptt.reset();
      stopSpeaker();
      void stopMic();
    },
    onState: input.onSession,
  });

  const subscription = glassesRemote?.addListener("remoteToggle", () => ptt.press()) ?? null;
  const appSubscription = AppState.addEventListener("change", (state) => standby.setActive(state === "active"));
  const routeSubscription = glassesRemote?.addListener("routeChange", touch) ?? null;

  return {
    sync: (plan: GlassesSessionPlan) => lifecycle.sync(plan),
    setContext: (next: GlassesContext) => {
      shared = next;
    },
    setStandbyLimit: (limitMs: number | null) => standby.setLimit(limitMs),
    speak,
    chime,
    canAnnounce: () => ready && ptt.phase === "idle" && !speaker,
    dispose: () => {
      subscription?.remove();
      appSubscription.remove();
      routeSubscription?.remove();
      return lifecycle.sync(null);
    },
  };
}
