import { useCallback, useEffect, useMemo, useRef } from "react";
import type { OrchestratorMessage } from "@milagre/shared/orchestrator";
import { mentionWhenQuiet, type SpokenIdea } from "@milagre/shared/idea-mentions";
import { useRealtimeCall } from "./useRealtimeCall";
import { useVoiceCall } from "./useVoiceCall";

type Voices = Parameters<typeof useVoiceCall>[2];

/** Brings `idea` up once the call is quiet, and no more than one idea in a call. */
function useIdeaMention({ phase, callId, mention }: Pick<ReturnType<typeof useVoiceCall>, "phase" | "callId" | "mention">, idea: SpokenIdea | null) {
  const mentionedIn = useRef<string | null>(null);
  const ideaId = idea?.id;
  const line = idea?.line;
  useEffect(() => {
    if (phase !== "listening" || !callId || !line || !ideaId || mentionedIn.current === callId) return;
    return mentionWhenQuiet(() => {
      const outcome = mention({ id: ideaId, line });
      if (outcome === "said") mentionedIn.current = callId;
      return outcome;
    });
  }, [phase, callId, ideaId, line, mention]);
}

/**
 * Angelo's call: through an OpenAI Realtime model when Realtime voice is on, else (and whenever that can't start)
 * Whisper, the router and Kokoro on this computer. Whichever runs is the call the page shows.
 */
export function useAngeloCall(
  messages: readonly OrchestratorMessage[],
  send: Parameters<typeof useVoiceCall>[1],
  voices: Voices,
  terms: readonly string[],
  realtime: boolean,
  idea: SpokenIdea | null,
) {
  const local = useVoiceCall(messages, send, voices, terms);
  const remote = useRealtimeCall(messages);
  const request = useRef(0);
  const { start: startLocal, phase: localPhase } = local;
  const { start: startRemote, phase: remotePhase } = remote;
  const idle = localPhase === "off" && remotePhase === "off";
  const start = useCallback(async () => {
    if (!idle) return;
    const mine = ++request.current;
    if (realtime && (await startRemote())) return;
    if (request.current === mine) await startLocal();
  }, [idle, realtime, startLocal, startRemote]);
  const error = [local.error, remote.error].filter((entry) => entry !== null).sort((a, b) => b.at - a.at)[0] ?? null;
  const current = remotePhase !== "off" ? remote : local;
  useIdeaMention(current, idea);
  const { end: endCurrent } = current;
  const end = useCallback(() => {
    request.current += 1;
    endCurrent();
  }, [endCurrent]);
  useEffect(
    () => () => {
      request.current += 1;
    },
    [],
  );
  return useMemo(() => ({ ...current, start, end, error }), [current, start, end, error]);
}
