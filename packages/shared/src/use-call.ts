import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { mentionWhenQuiet, type SpokenIdea } from "./idea-mentions.ts";
import { announceWhenQuiet, toggleMicrophone, type CallMessage, type callPlayback } from "./voice-turns.ts";

export type CallPhase = "off" | "setup" | "listening" | "thinking" | "speaking" | "muted";

/** Whether the caller muted themselves, at any point of the call, through the shared rule in `toggleMicrophone`. */
export function useMute(live: { current: CallPhase }, move: (phase: CallPhase) => void) {
  const [muted, setMuted] = useState(false);
  const micOff = useRef(false);
  const toggle = useCallback(
    (carryOn: { speaking: () => boolean; waiting: () => boolean }) => {
      const off = toggleMicrophone({ live, micOff }, move, carryOn);
      if (off !== null) setMuted(off);
    },
    [live, move],
  );
  const reset = useCallback(() => {
    micOff.current = false;
    setMuted(false);
  }, []);
  return useMemo(() => ({ muted, micOff, toggle, reset }), [muted, toggle, reset]);
}

/**
 * What Angelo says first in a call: each report it posts, once the call only listens and the caller isn't mid-request,
 * and an idea when `mention` is asked to bring one up.
 */
export function useSpeakingUp(
  phase: CallPhase,
  messages: readonly CallMessage[],
  call: {
    response: () => Pick<ReturnType<typeof callPlayback>, "announce" | "mention">;
    heard: { current: Set<string> };
    tracker: { current: { speaking: boolean } };
    request: { current: { busy: boolean } };
  },
) {
  const { response, heard, tracker, request } = call;
  const quiet = useCallback(() => !tracker.current.speaking && !request.current.busy, [tracker, request]);
  useEffect(() => {
    if (phase === "off" || phase === "setup") return;
    return announceWhenQuiet(() => response().announce(messages, heard.current, quiet));
  }, [messages, phase, response, heard, quiet]);
  return useCallback((idea: SpokenIdea) => response().mention(messages, idea, quiet), [response, messages, quiet]);
}

/** Brings `idea` up once the call is quiet, and no more than one idea in a call. */
export function useIdeaMention(
  { phase, callId, mention }: { phase: CallPhase; callId: string | null; mention: ReturnType<typeof useSpeakingUp> },
  idea: SpokenIdea | null,
) {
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
