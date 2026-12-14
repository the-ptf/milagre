import { useEffect, useRef, useState } from "react";
import { canRetractSuggestion, type OrchestratorSnapshot, type SuggestionAction } from "./orchestrator.mjs";

export const CONFIRMATION_MS = 3000;

export function useWorkSuggestion(
  snapshot: OrchestratorSnapshot | null,
  chatId: string,
  resolve: (id: string, action: SuggestionAction) => Promise<unknown>,
  hidden = false,
) {
  const entry =
    snapshot?.settings.enabled && snapshot.settings.suggestSeparateWorkInChats ? snapshot.suggestions?.find((item) => item.chatId === chatId) : undefined;
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [hiddenId, setHiddenId] = useState<string | null>(null);
  const [hovered, setHovered] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ id: string; message: string } | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const active = useRef(false);
  const accepted = entry?.status === "accepted" && pendingId === entry.id && hiddenId !== entry.id;
  const id = entry?.id;
  if (entry?.status === "pending" && pendingId !== entry.id) {
    setPendingId(entry.id);
    setFailure(null);
    setHovered(false);
  }
  if (hidden && hovered) setHovered(false);
  const expanded = !!entry?.permissionMode && expandedId === id && !accepted;
  useEffect(() => {
    if (!id || !accepted || hovered || busy) return;
    const timer = setTimeout(() => setHiddenId(id), CONFIRMATION_MS);
    return () => clearTimeout(timer);
  }, [id, accepted, hovered, busy]);
  async function act(action: SuggestionAction) {
    if (!entry || active.current) return;
    active.current = true;
    setBusy(true);
    setFailure(null);
    try {
      await resolve(entry.id, action);
    } catch (cause) {
      setFailure({ id: entry.id, message: cause instanceof Error ? cause.message : "Could not update the suggestion." });
    } finally {
      active.current = false;
      setBusy(false);
    }
  }
  const task = accepted ? snapshot?.tasks.find((item) => item.id === entry.id) : undefined;
  return {
    entry: entry?.status === "pending" || accepted ? entry : undefined,
    task,
    accepted,
    expanded,
    toggleBrief: () => setExpandedId(expanded ? null : (id ?? null)),
    accept: () => act(expanded ? "accept-brief" : "accept"),
    busy,
    error: failure && failure.id === id ? failure.message : "",
    canUndo: canRetractSuggestion(task),
    act,
    setHovered,
  };
}
