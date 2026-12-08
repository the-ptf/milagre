import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatDocumentsApi, ChatDocumentsListing, ChatDocumentTarget } from "@milagre/shared/chat-documents";
import { ipcErrorMessage } from "@milagre/shared/result";

export function useDocuments(api: ChatDocumentsApi | undefined, target: ChatDocumentTarget, active = true) {
  const [listing, setListing] = useState<ChatDocumentsListing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = target.chatId ?? target.linkId;
  const latest = useRef(target);
  latest.current = target;
  const live = useRef(0);

  const run = useCallback(
    async (call: (api: ChatDocumentsApi, target: ChatDocumentTarget) => Promise<ChatDocumentsListing>) => {
      if (!api) return false;
      const ticket = ++live.current;
      setBusy(true);
      setError(null);
      try {
        const next = await call(api, latest.current);
        if (ticket === live.current) setListing(next);
        return true;
      } catch (failure) {
        if (ticket === live.current) setError(ipcErrorMessage(failure));
        return false;
      } finally {
        if (ticket === live.current) setBusy(false);
      }
    },
    [api],
  );

  useEffect(() => {
    if (!active) return;
    setListing(null);
    void run((own, scope) => own.list(scope));
    return () => {
      live.current += 1;
    };
  }, [active, key, run]);

  return {
    listing,
    error,
    busy,
    clearError: () => setError(null),
    attach: (url: string, note?: string, connectorId?: string) =>
      run((own, scope) => own.attach({ ...scope, url, ...(note ? { note } : {}), ...(connectorId ? { connectorId } : {}) })),
    detach: (url: string) => run((own, scope) => own.detach({ ...scope, url })),
    setNote: (url: string, note: string) => run((own, scope) => own.setNote({ ...scope, url, note })),
  };
}
