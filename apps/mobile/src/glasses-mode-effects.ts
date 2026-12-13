import { useEffect } from "react";
import { AppState } from "react-native";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { CALL_LANGUAGES } from "@milagre/shared/orchestrator-voice";
import { sentAnswers, waitingKeys } from "./orchestrator-answers";
import { createPhoneSilero } from "./orchestrator-call-vad";
import { setGlassesAudioMode } from "./glasses-mode-audio";
import { glassesRemote } from "./glasses-remote";
import { askForMicrophone } from "./voice-recorder";
import { downloadWhisperModel, getTranscriber } from "./voice-transcription-whisper";
import { readDictationModel } from "./hosts-native";
import type { BoardItem } from "./orchestrator-board";
import type { GlassesPrompt } from "@milagre/shared/glasses-mode";

const KEEP_AWAKE = "glasses-mode";

type Voices = { language: "en" | "pt" };

export function useGlassesAnnouncements(
  needs: readonly BoardItem[],
  promptRows: { item: BoardItem; prompt: GlassesPrompt }[],
  announcePrompt: (row: { item: BoardItem; prompt: GlassesPrompt }) => Promise<void>,
) {
  useEffect(() => {
    sentAnswers.confirm(waitingKeys(needs));
    for (const row of promptRows) void announcePrompt(row);
  }, [announcePrompt, needs, promptRows]);
}

export function useGlassesRemoteSession(
  input: {
    enabled: boolean;
    orchestratorOn: boolean;
    client: { call: (method: string, args: unknown[]) => Promise<unknown> } | null;
    voices: Voices | null;
    togglePtt: () => void;
    stopMic: () => Promise<void>;
    stopSpeaker: () => void;
    onReady: () => void;
    onError: (message: string) => void;
    onBusy: (busy: boolean) => void;
    bindSpeechModel: (model: string) => void;
    bindSilero: (silero: Awaited<ReturnType<typeof createPhoneSilero>> | null) => void;
    setLiveEnabled: (enabled: boolean) => void;
    releaseSilero: () => void;
  },
) {
  const {
    enabled,
    orchestratorOn,
    client,
    voices,
    togglePtt,
    stopMic,
    stopSpeaker,
    onReady,
    onError,
    onBusy,
    bindSpeechModel,
    bindSilero,
    setLiveEnabled,
    releaseSilero,
  } = input;
  useEffect(() => {
    const native = glassesRemote;
    if (!native || !enabled || !orchestratorOn || !client || !voices) return;
    const subscription = native.addListener("remoteToggle", togglePtt);
    let cancelled = false;
    void (async () => {
      onBusy(true);
      try {
        if (!(await askForMicrophone()).granted) throw new Error("Permita o microfone nas Ajustes.");
        const transcriber = getTranscriber();
        if (!transcriber) throw new Error("Reconhecimento de voz indisponível.");
        const whisper = CALL_LANGUAGES.find((entry) => entry.value === voices.language)?.whisper ?? "en";
        const speechModel = await readDictationModel();
        if (transcriber.missingModel(whisper, speechModel)) await downloadWhisperModel(speechModel);
        await transcriber.prepare(whisper, speechModel);
        bindSpeechModel(speechModel);
        bindSilero(await createPhoneSilero().catch(() => null));
        await client.call("voice:prepare", []);
        await native.startSessionAsync("Milagre", "Modo óculos");
        if (cancelled) return;
        setLiveEnabled(true);
        onReady();
        void activateKeepAwakeAsync(KEEP_AWAKE).catch(() => {});
      } catch (cause) {
        if (!cancelled) onError(cause instanceof Error ? cause.message : "Não iniciou o modo óculos.");
      } finally {
        if (!cancelled) onBusy(false);
      }
    })();
    return () => {
      cancelled = true;
      subscription.remove();
      setLiveEnabled(false);
      void stopMic();
      stopSpeaker();
      void native.stopSessionAsync().catch(() => {});
      releaseSilero();
      void deactivateKeepAwake(KEEP_AWAKE).catch(() => {});
    };
  }, [
    bindSilero,
    bindSpeechModel,
    client,
    enabled,
    onBusy,
    onError,
    onReady,
    orchestratorOn,
    releaseSilero,
    setLiveEnabled,
    stopMic,
    stopSpeaker,
    togglePtt,
    voices,
  ]);
}

export function useGlassesBackgroundAudio(enabled: boolean) {
  useEffect(() => {
    if (!enabled || AppState.currentState === "active") return;
    void setGlassesAudioMode().catch(() => {});
  }, [enabled]);
}