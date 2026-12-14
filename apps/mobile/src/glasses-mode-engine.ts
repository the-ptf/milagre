import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { CALL_LANGUAGES } from "@milagre/shared/orchestrator-voice";
import { spokenGlassesListening, type GlassesLanguage } from "@milagre/shared/glasses-mode";
import { createLoudnessSpeech, createTurnTracker, onlyFiller, pcm16 } from "@milagre/shared/voice-turns";
import { createPhoneSpeaker, playCallChime, type PhoneSpeaker } from "./orchestrator-call-audio";
import { createPhoneSilero, type PhoneSilero } from "./orchestrator-call-vad";
import { openGlassesMic, setGlassesAudioMode, type GlassesMic } from "./glasses-mode-audio";
import { glassesRemote } from "./glasses-remote";
import { createGlassesPtt, type GlassesPttPhase } from "./glasses-ptt";
import { createGlassesSession, MICROPHONE_BLOCKED, type GlassesSessionPlan, type GlassesSessionState } from "./glasses-session-lifecycle";
import { askForMicrophone } from "./voice-recorder";
import { downloadWhisperModel, getTranscriber } from "./voice-transcription-whisper";
import { readDictationModel } from "./hosts-native";
import type { Client } from "./client";

const KEEP_AWAKE = "glasses-mode";
const TURN_SILENCE_MS = 650;
const NO_SPEECH_MS = 8000;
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
  let speaker: { playback: PhoneSpeaker; done: () => void } | null = null;
  let ready = false;
  let vad: PhoneSilero | null = null;
  let speechModel = "";
  let language: GlassesLanguage = "en";
  let prompt: { key: string; line: Promise<Line> } | null = null;
  let quiet: ReturnType<typeof setTimeout> | null = null;

  const nowPlaying = (label: string, rate: number) => void glassesRemote?.updateNowPlayingAsync(TITLE, label, rate).catch(() => {});

  const voiceKey = (line: string, voices: GlassesVoices) => `${voices.language}|${voices.en}|${voices.pt}|${voices.speed}|${line}`;

  const synthesize = (line: string): Promise<Line> => {
    const { client, voices } = context();
    if (!client || !voices) return Promise.reject(new Error("No computer"));
    const key = voiceKey(line, voices);
    if (prompt?.key === key) return prompt.line;
    return client.call<Line>("voice:synthesize", [line, voices]);
  };

  const warmPrompt = () => {
    const { client, voices } = context();
    if (!client || !voices) return;
    const line = spokenGlassesListening(language);
    const key = voiceKey(line, voices);
    if (prompt?.key === key) return;
    const audio = client.call<Line>("voice:synthesize", [line, voices]);
    prompt = { key, line: audio };
    audio.catch(() => {
      if (prompt?.key === key) prompt = null;
    });
  };

  const clearQuiet = () => {
    if (quiet) clearTimeout(quiet);
    quiet = null;
  };

  const stopMic = async () => {
    clearQuiet();
    const current = mic;
    mic = null;
    if (!current) return;
    await current.close().catch(() => {});
    nowPlaying(IDLE_LABEL, 0);
  };

  const stopSpeaker = () => {
    const current = speaker;
    speaker = null;
    if (!current) return;
    current.playback.stop();
    current.done();
  };

  const speak = async (line: string) => {
    const { client, voices } = context();
    if (!ready || !client || !voices || !line.trim()) return;
    stopSpeaker();
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        if (speaker?.done === done) speaker = null;
        resolve();
      };
      const playback = createPhoneSpeaker({ synthesize, onStart: () => {}, onDone: done, onSkipped: done, level });
      speaker = { playback, done };
      playback.add(line);
      playback.finish();
    });
  };

  const finish = async (audio: Float32Array) => {
    tracker.reset();
    const { voices, terms, heard } = context();
    if (!audio.length || !voices) return;
    const said = (
      (await getTranscriber()?.transcribe(pcm16(audio), { language: whisperLanguage(language), terms: [...terms], model: speechModel })) ?? ""
    ).trim();
    if (!said || onlyFiller(said)) return;
    await heard(said);
  };

  const ptt = createGlassesPtt({
    now: () => Date.now(),
    ready: () => ready,
    speaking: () => !!speaker,
    chime: (kind) => playCallChime(kind),
    prompt: () => speak(spokenGlassesListening(language)),
    openMic: async () => {
      if (!(await askForMicrophone()).granted) throw new Error(MICROPHONE_BLOCKED);
      tracker.reset();
      mic = await openGlassesMic(onFrame);
      nowPlaying(LISTENING_LABEL, 1);
      clearQuiet();
      quiet = setTimeout(() => void ptt.end(new Float32Array(0)), NO_SPEECH_MS);
    },
    closeMic: stopMic,
    heardSoFar: () => tracker.heard(),
    finish,
    onPhase: input.onPtt,
    onError: input.onError,
  });

  function onFrame(frame: Float32Array) {
    if (ptt.phase !== "listening") return;
    const loud = loudness(frame);
    const chance = vad ? vad.feed(frame) : loud.chance;
    const event = tracker.feed(frame, chance);
    if (event?.type === "start") clearQuiet();
    if (event?.type === "timeout" || event?.type === "pause") void ptt.end(event.audio);
  }

  const lifecycle = createGlassesSession<PhoneSilero>({
    microphoneAllowed: async () => (await askForMicrophone()).granted,
    prepareSpeech: async (next) => {
      const transcriber = getTranscriber();
      if (!transcriber) throw new Error("Speech recognition isn't available on this phone.");
      const model = await readDictationModel();
      if (transcriber.missingModel(whisperLanguage(next), model)) await downloadWhisperModel(model);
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
      if (!glassesRemote) throw new Error("This build of Milagre can't use glasses mode.");
      await glassesRemote.startSessionAsync(TITLE, IDLE_LABEL);
    },
    stopRemote: async () => {
      await glassesRemote?.stopSessionAsync();
    },
    setAudioMode: setGlassesAudioMode,
    keepAwake: (on) => {
      if (on) void activateKeepAwakeAsync(KEEP_AWAKE).catch(() => {});
      else void deactivateKeepAwake(KEEP_AWAKE).catch(() => {});
    },
    onReady: (session) => {
      speechModel = session.speechModel;
      vad = session.vad;
      language = session.language;
      ready = true;
      warmPrompt();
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

  return {
    sync: (plan: GlassesSessionPlan) => lifecycle.sync(plan),
    setContext: (next: GlassesContext) => {
      shared = next;
    },
    press: () => ptt.press(),
    speak,
    canAnnounce: () => ready && ptt.phase === "idle" && !speaker,
    dispose: () => {
      subscription?.remove();
      return lifecycle.sync(null);
    },
  };
}

export type GlassesEngine = ReturnType<typeof createGlassesEngine>;
