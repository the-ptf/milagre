import { useCallback, useMemo } from "react";
import type { OrchestratorMessage } from "@milagre/shared/orchestrator";
import { useRealtimeCall } from "./useRealtimeCall";
import { useVoiceCall } from "./useVoiceCall";

type Voices = Parameters<typeof useVoiceCall>[2];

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
) {
  const local = useVoiceCall(messages, send, voices, terms);
  const remote = useRealtimeCall(messages);
  const { start: startLocal } = local;
  const { start: startRemote } = remote;
  const start = useCallback(async () => {
    if (!realtime || !(await startRemote())) await startLocal();
  }, [realtime, startLocal, startRemote]);
  const error = [local.error, remote.error].filter((entry) => entry !== null).sort((a, b) => b.at - a.at)[0] ?? null;
  const current = remote.phase !== "off" ? remote : local;
  return useMemo(() => ({ ...current, start, error }), [current, start, error]);
}
