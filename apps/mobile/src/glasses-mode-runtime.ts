import { useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { callTerms } from "@milagre/shared/dictation";
import { ideaToBringUp } from "@milagre/shared/idea-mentions";
import type { GlassesLanguage } from "@milagre/shared/glasses-mode";
import { columnItems } from "./orchestrator-board";
import { sentAnswers, waitingKeys, withAnswers } from "./orchestrator-answers";
import { glassesPromptItems } from "./glasses-board-prompts";
import { useGlassesDialogVoice } from "./glasses-mode-dialog-voice";
import { createGlassesEngine, OPEN_MILAGRE, type GlassesVoices } from "./glasses-mode-engine";
import { createGlassesReplies } from "./glasses-reply";
import { glassesStandbyOption, useGlassesMode, useGlassesStandbyLimit } from "./glasses-mode-setting";
import type { GlassesPttPhase } from "./glasses-ptt";
import { glassesSessionPlan, steadyGlassesPlan, type GlassesSessionPlan, type GlassesSessionState } from "./glasses-session-lifecycle";
import { useSession } from "./session";
import { useOrchestrator } from "./use-orchestrator";
import { useOrchestratorClient } from "./use-orchestrator-client";
import { routableProjects, useOrchestratorProjects } from "./use-orchestrator-lists";
import { useAnswers, useOrchestratorBoard } from "./use-orchestrator-board";
import type { OrchestratorStore } from "./orchestrator-store";

const NO_TASKS: never[] = [];

function glassesHint(input: { enabled: boolean; orchestratorOn: boolean; session: GlassesSessionState; ptt: GlassesPttPhase }) {
  if (!input.enabled) return "";
  if (!input.orchestratorOn) return "Turn on Angelo on your computer to use glasses mode.";
  if (input.session.phase === "starting") return "Starting glasses mode…";
  if (input.session.phase !== "ready") return "";
  if (input.ptt === "opening") return "Calling Angelo…";
  if (input.ptt === "listening") return "On a call with Angelo. Tap the temple to hang up.";
  if (input.ptt === "working") return "Getting the answer… Tap the temple to hang up.";
  return "Glasses mode is on. Tap the temple to call Angelo.";
}

export function useGlassesModeRuntime() {
  const [enabled] = useGlassesMode();
  const { limitMs } = glassesStandbyOption(useGlassesStandbyLimit()[0]);
  const session = useSession();
  const home = useOrchestratorClient();
  const { snapshot, store } = useOrchestrator(home.client);
  const answers = useAnswers();
  const settings = snapshot?.settings;
  const orchestratorOn = !!settings?.enabled;
  const { items } = useOrchestratorBoard(orchestratorOn && snapshot ? snapshot.tasks : NO_TASKS, home.hostId);
  const shown = useMemo(() => withAnswers(items, answers), [items, answers]);
  const needs = useMemo(() => columnItems(shown, "needs"), [shown]);
  const promptRows = useMemo(() => glassesPromptItems(needs), [needs]);
  const language: GlassesLanguage | null = settings ? (settings.callLanguage === "pt" ? "pt" : "en") : null;
  const voices = useMemo<GlassesVoices | null>(() => {
    if (!settings) return null;
    return { ...settings.callVoices, speed: settings.callSpeed, language: settings.callLanguage === "pt" ? "pt" : "en" };
  }, [settings]);
  const listed = useOrchestratorProjects(orchestratorOn ? home.client : null);
  const projectNames = useMemo(
    () => routableProjects(listed, home.recent).map((project) => project.name ?? project.path.split("/").pop() ?? ""),
    [listed, home.recent],
  );
  const terms = useMemo(
    () => (settings ? callTerms({ name: settings.name, projects: projectNames, tasks: snapshot?.tasks.map((task) => task.title) ?? [] }) : []),
    [settings, projectNames, snapshot?.tasks],
  );
  const [sessionState, setSessionState] = useState<GlassesSessionState>({ phase: "off", error: "" });
  const [ptt, setPtt] = useState<GlassesPttPhase>("idle");
  const [pttError, setPttError] = useState("");
  const storeRef = useRef<OrchestratorStore | null>(null);
  const [replies] = useState(createGlassesReplies);
  const [call] = useState(() => `glasses-${Date.now().toString(36)}`);
  const [engine] = useState(() =>
    createGlassesEngine({
      onSession: (state) => {
        setPttError("");
        setSessionState(state);
      },
      onPtt: (phase) => {
        if (phase === "opening") setPttError("");
        setPtt(phase);
      },
      onError: setPttError,
    }),
  );

  const { heard, announcePrompt, announceIdea } = useGlassesDialogVoice({
    client: home.client,
    home,
    session,
    storeRef,
    needs,
    shown,
    speak: engine.speak,
    chime: engine.chime,
    replies,
    call,
    language: language ?? "en",
  });

  const messages = snapshot?.messages;
  useEffect(() => {
    replies.update(messages ?? []);
  }, [messages, replies]);

  useEffect(() => {
    storeRef.current = store;
    engine.setContext({ client: home.client, voices, terms, heard });
  });

  const plan = glassesSessionPlan({ enabled, orchestratorOn, hostId: home.client ? home.hostId : null, language });
  const planKey = plan?.key ?? null;
  const running = useRef<GlassesSessionPlan>(null);
  useEffect(() => {
    const next = planKey && language ? { key: planKey, language } : null;
    const sync = () => {
      running.current = steadyGlassesPlan({ current: running.current, next, enabled, active: AppState.currentState === "active" });
      void engine.sync(running.current);
    };
    sync();
    const watch = AppState.addEventListener("change", sync);
    return () => watch.remove();
  }, [enabled, engine, planKey, language]);

  useEffect(() => {
    const opened = AppState.addEventListener("change", (state) => {
      if (state === "active") setPttError((current) => (current === OPEN_MILAGRE ? "" : current));
    });
    return () => opened.remove();
  }, []);

  useEffect(() => engine.setStandbyLimit(limitMs), [engine, limitMs]);

  useEffect(() => () => void engine.dispose(), [engine]);

  const ready = sessionState.phase === "ready";
  useEffect(() => {
    sentAnswers.confirm(waitingKeys(needs));
  }, [needs]);
  useEffect(() => {
    if (!ready || ptt !== "idle" || !engine.canAnnounce()) return;
    for (const row of promptRows) void announcePrompt(row);
  }, [announcePrompt, engine, promptRows, ptt, ready]);
  useEffect(() => {
    if (!ready || ptt !== "idle" || !settings || !messages || !engine.canAnnounce()) return;
    const idea = ideaToBringUp(messages, settings, needs.length);
    if (idea) void announceIdea(idea);
  }, [announceIdea, engine, messages, needs.length, ptt, ready, settings]);

  return {
    error: enabled ? sessionState.error || pttError : "",
    hint: glassesHint({ enabled, orchestratorOn, session: sessionState, ptt }),
  };
}
