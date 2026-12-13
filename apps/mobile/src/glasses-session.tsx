import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { CALL_LANGUAGES } from "@milagre/shared/orchestrator-voice";
import { callTerms } from "@milagre/shared/dictation";
import {
  glassesDialogReduce,
  isGlassesStatusQuery,
  matchGlassesOption,
  spokenGlassesPromptSummary,
  spokenGlassesStatusSummary,
  spokenGlassesTaskSent,
  type GlassesDialogState,
  type GlassesPrompt,
} from "@milagre/shared/glasses-mode";
import { createLoudnessSpeech, createTurnTracker, onlyFiller, pcm16, type TurnEvent } from "@milagre/shared/voice-turns";
import type { PermissionDecision } from "@milagre/shared/model";
import { columnItems, type BoardItem } from "./orchestrator-board";
import { sentAnswers, waitingKeys, withAnswers } from "./orchestrator-answers";
import { glassesPromptItems } from "./glasses-board-prompts";
import { createPhoneSpeaker, playCallChime, type PhoneSpeaker } from "./orchestrator-call-audio";
import { createPhoneSilero } from "./orchestrator-call-vad";
import { openGlassesMic, setGlassesAudioMode, type GlassesMic } from "./glasses-mode-audio";
import { glassesRemote } from "./glasses-remote";
import { useGlassesMode } from "./glasses-mode-setting";
import { askForMicrophone } from "./voice-recorder";
import { downloadWhisperModel, getTranscriber } from "./voice-transcription-whisper";
import { readDictationModel } from "./hosts-native";
import { taskChatKey, taskClient } from "./orchestrator-actions";
import { useSession } from "./session";
import { useOrchestrator } from "./use-orchestrator";
import { useOrchestratorClient } from "./use-orchestrator-client";
import { useAnswers, useOrchestratorBoard } from "./use-orchestrator-board";
import type { OrchestratorStore } from "./orchestrator-store";

const NO_TASKS: never[] = [];
const TURN_SILENCE_MS = 650;
const KEEP_AWAKE = "glasses-mode";

type Voices = { en: string; pt: string; speed: number; language: "en" | "pt" };

type GlassesSession = {
  busy: boolean;
  error: string;
  hint: string;
};

const Context = createContext<GlassesSession>({ busy: false, error: "", hint: "" });
export const useGlassesSession = () => useContext(Context);

type ActivePrompt = { prompt: GlassesPrompt; item: BoardItem };

function transcribe(audio: Float32Array, voices: Voices, terms: readonly string[], model: string) {
  const language = CALL_LANGUAGES.find((entry) => entry.value === voices.language)?.whisper ?? "en";
  return getTranscriber()?.transcribe(pcm16(audio), { language, terms: [...terms], model }) ?? Promise.resolve("");
}

export function GlassesModeProvider({ children }: { children: ReactNode }) {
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
  const dialog = useRef<GlassesDialogState>({ step: "idle" });
  const active = useRef<ActivePrompt | null>(null);
  const announced = useRef(new Set<string>());
  const mic = useRef<GlassesMic | null>(null);
  const speaker = useRef<PhoneSpeaker | null>(null);
  const silero = useRef<Awaited<ReturnType<typeof createPhoneSilero>> | null>(null);
  const tracker = useRef(createTurnTracker({ maxSilenceMs: TURN_SILENCE_MS }));
  const loudness = useRef(createLoudnessSpeech());
  const model = useRef("");
  const level = useRef(0);
  const client = home.client;
  const storeRef = useRef<OrchestratorStore | null>(store);
  storeRef.current = store;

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

  const submitAnswer = useCallback(
    async (text: string) => {
      const current = active.current;
      const hostStore = storeRef.current;
      const hostClient = client;
      if (!current || !hostStore || !hostClient) return;
      const { item, prompt } = current;
      const key = prompt.key;
      await sentAnswers.send(key, async () => {
        if (item.kind === "needs-answer") {
          const label = matchGlassesOption(text, item.task.question?.options?.map((option) => option.label) ?? []) ?? text.trim();
          if (!label) throw new Error("Resposta vazia");
          await hostStore.act("orchestrator:task:answer", [item.task.id, label]);
          return;
        }
        const chatId = taskChatKey(item.task);
        if (!chatId || item.ask?.kind !== "question") throw new Error("Não consigo responder aqui");
        const request = item.ask.request;
        const question = request.questions[0];
        if (!question) throw new Error("Pergunta inválida");
        const labels = question.options?.map((option) => option.label) ?? [];
        const picked = question.options?.length ? matchGlassesOption(text, labels) : null;
        const answersPayload = picked ? { [question.id]: [picked] } : { [question.id]: [text.trim()] };
        const task = item.task;
        await taskClient(task, session, home).call("agent:answer-question", [{ chatId, requestId: request.requestId, answers: answersPayload, summary: text.trim() }]);
      });
      dialog.current = { step: "idle" };
      active.current = null;
    },
    [client, home, session],
  );

  const submitApproval = useCallback(
    async (decision: PermissionDecision) => {
      const current = active.current;
      if (!current?.item.ask || current.item.ask.kind !== "approval") return;
      const key = current.prompt.key;
      const chatId = taskChatKey(current.item.task);
      if (!chatId) return;
      await sentAnswers.send(key, () =>
        taskClient(current.item.task, session, home).call("agent:respond-permission", [
          { chatId, requestId: current.item.ask!.request.requestId, decision },
        ]),
      );
      dialog.current = { step: "idle" };
      active.current = null;
    },
    [home, session],
  );

  const applyEffects = useCallback(
    async (effects: ReturnType<typeof glassesDialogReduce>["effects"]) => {
      for (const effect of effects) {
        if (effect.type === "speak") await speak(effect.line);
        if (effect.type === "answer") await submitAnswer(effect.text);
        if (effect.type === "approve" || effect.type === "deny") await submitApproval(effect.decision);
      }
    },
    [speak, submitAnswer, submitApproval],
  );

  const heard = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || onlyFiller(trimmed)) return;
      if (dialog.current.step !== "idle") {
        const result = glassesDialogReduce(dialog.current, { type: "heard", text: trimmed });
        dialog.current = result.state;
        await applyEffects(result.effects);
        return;
      }
      if (isGlassesStatusQuery(trimmed)) {
        const running = columnItems(shown, "running");
        const waiting = needs.length;
        const line = spokenGlassesStatusSummary({
          running: running.length,
          waiting,
          runningDetail: running[0]?.task.title,
          waitingDetail: needs[0] ? (glassesPromptItems(needs)[0]?.prompt.text ?? needs[0].detail) : null,
        });
        await speak(line);
        return;
      }
      if (!storeRef.current) return;
      await storeRef.current.send(trimmed);
      await speak(spokenGlassesTaskSent());
    },
    [applyEffects, needs, shown, speak],
  );

  const endTurn = useCallback(
    async (audio: Float32Array) => {
      tracker.current.reset();
      await stopMic();
      if (!audio.length || !voices) return;
      const said = (await transcribe(audio, voices, terms, model.current)).trim();
      await heard(said);
    },
    [heard, stopMic, terms, voices],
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
      const loud = loudness.current(frame);
      const chance = silero.current ? silero.current.feed(frame) : loud.chance;
      const event = tracker.current.feed(frame, chance);
      if (event) onTurn(event);
    },
    [onTurn],
  );

  const startListen = useCallback(async () => {
    if (!voices || live.current.speaking || live.current.listening) return;
    if (!(await askForMicrophone()).granted) {
      setError("Permita o microfone para usar o modo óculos.");
      return;
    }
    setError("");
    tracker.current.reset();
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
  }, [onFrame, speak, stopMic, voices]);

  const togglePtt = useCallback(() => {
    if (live.current.speaking) return;
    if (live.current.listening) void endTurn(tracker.current.heard());
    else void startListen();
  }, [endTurn, startListen]);

  const announcePrompt = useCallback(
    async (row: { item: BoardItem; prompt: GlassesPrompt }) => {
      if (announced.current.has(row.prompt.key) || dialog.current.step !== "idle") return;
      announced.current.add(row.prompt.key);
      active.current = row;
      dialog.current = glassesDialogReduce({ step: "idle" }, { type: "open", prompt: row.prompt }).state;
      await playCallChime("start");
      await speak(spokenGlassesPromptSummary(row.prompt));
    },
    [speak],
  );

  useEffect(() => {
    sentAnswers.confirm(waitingKeys(needs));
    for (const row of promptRows) void announcePrompt(row);
  }, [announcePrompt, needs, promptRows]);

  useEffect(() => {
    const native = glassesRemote;
    if (!native || !enabled || !orchestratorOn || !client || !voices) return;
    let subscription = native.addListener("remoteToggle", togglePtt);
    let cancelled = false;
    setBusy(true);
    void (async () => {
      try {
        if (!(await askForMicrophone()).granted) throw new Error("Permita o microfone nas Ajustes.");
        const transcriber = getTranscriber();
        if (!transcriber) throw new Error("Reconhecimento de voz indisponível.");
        const whisper = CALL_LANGUAGES.find((entry) => entry.value === voices.language)?.whisper ?? "en";
        const speechModel = await readDictationModel();
        if (transcriber.missingModel(whisper, speechModel)) await downloadWhisperModel(speechModel);
        await transcriber.prepare(whisper, speechModel);
        model.current = speechModel;
        silero.current = await createPhoneSilero().catch(() => null);
        await client.call("voice:prepare", []);
        await native.startSessionAsync("Milagre", "Modo óculos");
        if (cancelled) return;
        live.current.enabled = true;
        setError("");
        void activateKeepAwakeAsync(KEEP_AWAKE).catch(() => {});
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "Não iniciou o modo óculos.");
      } finally {
        if (!cancelled) setBusy(false);
      }
    })();
    return () => {
      cancelled = true;
      subscription.remove();
      live.current = { enabled: false, listening: false, speaking: false };
      void stopMic();
      stopSpeaker();
      void native.stopSessionAsync().catch(() => {});
      void silero.current?.release();
      void deactivateKeepAwake(KEEP_AWAKE).catch(() => {});
    };
  }, [client, enabled, orchestratorOn, stopMic, stopSpeaker, togglePtt, voices]);

  useEffect(() => {
    if (!enabled || AppState.currentState === "active") return;
    void setGlassesAudioMode().catch(() => {});
  }, [enabled]);

  const value = useMemo(() => ({ busy, error, hint }), [busy, error, hint]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
};