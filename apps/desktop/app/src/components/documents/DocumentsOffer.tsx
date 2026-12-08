import { useEffect, useState } from "react";
import { notionUrlIn } from "@milagre/shared/chat-documents";
import { ipcErrorMessage } from "@milagre/shared/result";
import { Button } from "../primitives/Button";
import { useBridge } from "../../lib/computer-bridge";

export function DocumentsOffer({ chatId, readOnly }: { chatId: string; readOnly: boolean }) {
  const api = useBridge().chatDocuments;
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  useEffect(() => {
    setUrl(null);
    if (readOnly) return;
    const onPaste = (event: ClipboardEvent) => {
      const inComposer = event.target instanceof Element && event.target.closest("[data-composer-wrap]");
      const found = inComposer ? notionUrlIn(event.clipboardData?.getData("text/plain")) : null;
      if (!found) return;
      setUrl(found);
      setState({ busy: false, error: null });
    };
    document.addEventListener("paste", onPaste, true);
    return () => document.removeEventListener("paste", onPaste, true);
  }, [chatId, readOnly]);
  async function attach() {
    if (!url) return;
    setState({ busy: true, error: null });
    try {
      await api.attach({ chatId, url });
      setUrl(null);
      setState({ busy: false, error: null });
    } catch (failure) {
      setState({ busy: false, error: ipcErrorMessage(failure) });
    }
  }
  if (!url) return null;
  return (
    <div data-pasted-document role="status" className="flex items-center gap-2 rounded-card bg-surface px-3 py-1.5 text-12 text-ink-2 shadow-raised">
      <span className="max-w-64 min-w-0 flex-1 truncate">{state.error ?? `Notion page pasted: ${url}`}</span>
      <Button variant="secondary" size={24} disabled={state.busy} onClick={() => void attach()}>
        {state.busy ? "Attaching…" : "Attach as Document"}
      </Button>
      <Button variant="quiet" size={24} onClick={() => setUrl(null)}>
        Dismiss
      </Button>
    </div>
  );
}
