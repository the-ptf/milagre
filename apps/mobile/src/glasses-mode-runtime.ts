import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CALL_LANGUAGES } from "@milagre/shared/orchestrator-voice";
import { callTerms } from "@milagre/shared/dictation";
import { createLoudnessSpeech, createTurnTracker, onlyFiller, pcm16, type TurnEvent } from "@milagre/shared/voice-turns";
import { columnItems } from "./orchestrator-board";
import { withAnswers } from "./orchestrator-answers";
import { glassesPromptItems } from "./glasses-board-prompts";
import { createPhoneSpeaker, type PhoneSpeaker } from "./orchestrator-call-audio";
import { createPhoneSilero } from "./orchestrator-call-vad";
import { openGlassesMic, setGlassesAudioMode, type GlassesMic } from "./glasses-mode-audio";
import { glassesRemote } from "./glasses-remote";
import { useGlassesDialogVoice } from "./glasses-mode-dialog-voice";
import { useGlassesAnnouncements, useGlassesBackgroundAudio, useGlassesRemoteSession } from "./glasses-mode-effects";
import { useGlassesMode } from "./glasses-mode-setting";
import { askForMicrophone } from "./voice-recorder";
import { getTranscriber } from "./voice-transcription-whisper";
import { useSession } from "./session";
import { useOrchestrator } from "./use-orchestrator";
import { useOrchestratorClient } from "./use-orchestrator-client";
import { useAnswers, useOrchestratorBoard } from "./use-orchestrator-board";
import type { OrchestratorStore } from "./orchestrator-store";

const NO_TASKS: never[] = [];
const TURN_SILENCE_MS = 650;

type Voices = { en: string; pt: string; speed: number; language: "en" | "pt" };

function transcribe(audio: Float32Array, voices: Voices, terms: readonly string[], model: string) {
  const language = CALL_LANGUAGES.find((entry) => entry.value === voices.language)?.whisper ?? "en";
  return getTranscriber()?.transcribe(pcm16(audio), { language, terms: [...terms], model }) ?? Promise.resolve("");
}

export function useGlassesModeRuntime() {
  const [enabled] = useGlassesMode();
  const session = useSession();
  const home = useOrchestratorClient();
  const { snapshot, store } = useOrchestrator(home.client);
  const answers = useAnswers();
  const settings = snapshot?.settings;
  const orchestratorOn = !!settings?.enabled;
  const { items } = useOrchestratorBoard(snapshot?.settings.enabled ? snapshot.tasks : NO_TASKS, home.hostId);
  const shown = useMemo(() => withAnswers(items, answers), [items, answers]);
  const needs = useMemo(() => columnItems(shown, "needs"), [shown]);
  const promptRows = useMemo(() => glassesPromptItems(needs), [needs]);
  const voices = useMemo<Voices | null>(() => {
    if (!settings) return null;
    return { ...settings.callVoices, speed: settings.callSpeed, language: settings.callLanguage };
  }, [settings]);
  const terms = useMemo(
    () => (settings ? callTerms({ name: settings.name, projects: [], tasks: snapshot?.tasks.map((task) => task.title) ?? [] }) : []),
    [settings, snapshot?.tasks],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [listening, setListening] = useState(false);
  const live = useRef({ enabled: false, listening: false, speaking: false });
  const mic = useRef<GlassesMic | null>(null);
  const speaker = useRef<PhoneSpeaker | null>(null);
  const silero = useRef<Awaited<ReturnType<typeof createPhoneSilero>> | null>(null);
  const tracker = useMemo(() => createTurnTracker({ maxSilenceMs: TURN_SILENCE_MS }), []);
  const loudness = useMemo(() => createLoudnessSpeech(), []);
  const model = useRef("");
  const level = useRef(0);
  const client = home.client;
  const storeRef = useRef<OrchestratorStore | null>(null);
  useEffect(() => {
    storeRef.current = store;
  }, [store]);

  const hint = enabled
    ? orchestratorOn
      ? listening
        ? "Ouvindo… toque de novo para parar."
        : "Modo óculos ativo. Toque na haste para falar."
      : "Ligue o Angelo neste computador para usar o modo óculos."
    : "";

  const synthesize = useCallback(
    (line: string) => {
      if (!client || !voices) return Promise.reject(new Error("No computer"));
      return client.call<{ audio: string; sampleRate: number }>("voice:synthesize", [line, voices]);
    },
    [client, voices],
  );

  const stopMic = useCallback(async () => {
    const current = mic.current;
    mic.current = null;
    live.current.listening = false;
    setListening(false);
    if (current) await current.close().catch(() => {});
  }, []);

  const stopSpeaker = useCallback(() => {
    speaker.current?.stop();
    speaker.current = null;
    live.current.speaking = false;
  }, []);

  const speak = useCallback(
    async (line: string) => {
      if (!client || !voices || !line.trim()) return;
      await stopMic();
      stopSpeaker();
      live.current.speaking = true;
      await new Promise<void>((resolve) => {
        const playback = createPhoneSpeaker({
          synthesize,
          onStart: () => {},
          onDone: () => {
            live.current.speaking = false;
            resolve();
          },
          onSkipped: () => {
            live.current.speaking = false;
            resolve();
          },
          level,
        });
        speaker.current = playback;
        playback.add(line);
        playback.finish();
      });
      void glassesRemote?.updateNowPlayingAsync("Milagre", "Modo óculos", 0).catch(() => {});
    },
    [client, stopMic, stopSpeaker, synthesize, voices],
  );

  const { heard, announcePrompt } = useGlassesDialogVoice({
    client,
    home,
    session,
    storeRef,
    needs,
    shown,
    speak,
  });

  const endTurn = useCallback(
    async (audio: Float32Array) => {
      tracker.reset();
      await stopMic();
      if (!audio.length || !voices) return;
      const said = (await transcribe(audio, voices, terms, model.current)).trim();
      if (!said || onlyFiller(said)) return;
      await heard(said);
    },
    [heard, stopMic, terms, tracker, voices],
  );

  const onTurn = useCallback(
    (event: TurnEvent) => {
      if (event.type === "misfire") return;
      if (event.type === "timeout" || event.type === "pause") void endTurn(event.audio);
    },
    [endTurn],
  );

  const onFrame = useCallback(
    (frame: Float32Array) => {
      if (!live.current.listening) return;
      const loud = loudness(frame);
      const chance = silero.current ? silero.current.feed(frame) : loud.chance;
      const event = tracker.feed(frame, chance);
      if (event) onTurn(event);
    },
    [loudness, onTurn, tracker],
  );

  const startListen = useCallback(async () => {
    if (!voices || live.current.speaking || live.current.listening) return;
    if (!(await askForMicrophone()).granted) {
      setError("Permita o microfone para usar o modo óculos.");
      return;
    }
    setError("");
    tracker.reset();
    try {
      await setGlassesAudioMode();
      const opened = await openGlassesMic(onFrame);
      mic.current = opened;
      live.current.listening = true;
      setListening(true);
      void glassesRemote?.updateNowPlayingAsync("Milagre", "Ouvindo", 1).catch(() => {});
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não abri o microfone.");
      await stopMic();
    }
  }, [onFrame, stopMic, tracker, voices]);

  const togglePtt = useCallback(() => {
    if (live.current.speaking) return;
    if (live.current.listening) void endTurn(tracker.heard());
    else void startListen();
  }, [endTurn, startListen, tracker]);

  const bindSpeechModel = useCallback((value: string) => {
    model.current = value;
  }, []);
  const bindSilero = useCallback((value: Awaited<ReturnType<typeof createPhoneSilero>> | null) => {
    silero.current = value;
  }, []);
  const setLiveEnabled = useCallback((value: boolean) => {
    live.current.enabled = value;
    if (!value) live.current = { enabled: false, listening: false, speaking: false };
  }, []);
  const releaseSilero = useCallback(() => {
    void silero.current?.release();
    silero.current = null;
  }, []);

  useGlassesAnnouncements(needs, promptRows, announcePrompt);
  useGlassesRemoteSession({
    enabled,
    orchestratorOn,
    client,
    voices,
    togglePtt,
    stopMic,
    stopSpeaker,
    onReady: () => setError(""),
    onError: (message) => setError(message),
    onBusy: setBusy,
    bindSpeechModel,
    bindSilero,
    setLiveEnabled,
    releaseSilero,
  });
  useGlassesBackgroundAudio(enabled);

  return { busy, error, hint };
}
