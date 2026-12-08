import { useEffect, useRef, useState } from "react";
import { MAX_DOCUMENTS, MAX_NOTE, notionDocumentUrl, type ChatDocumentsApi, type ChatDocumentTarget } from "@milagre/shared/chat-documents";
import { Button } from "../primitives/Button";
import { EmptyState } from "../primitives/EmptyState";
import { Input } from "../primitives/Field";
import { InlineError } from "../primitives/InlineError";
import { SectionLabel } from "../primitives/SectionLabel";
import { Select } from "../primitives/Select";
import { attachBlocker, documentWarning } from "../../lib/documents";
import { requestConnectorsSettings } from "../../lib/documents-requests";
import { DocumentRow } from "./DocumentRow";
import { useDocuments } from "./useDocuments";

export function DocumentsList({
  api,
  target,
  readOnly = false,
  initialUrl = "",
  onCount,
}: {
  api: ChatDocumentsApi | undefined;
  target: ChatDocumentTarget;
  readOnly?: boolean;
  initialUrl?: string;
  onCount?: (count: number) => void;
}) {
  const { listing, error, busy, attach, detach, setNote, clearError } = useDocuments(api, target);
  const [url, setUrl] = useState(initialUrl);
  const [note, setAttachNote] = useState("");
  const [connectorId, setConnectorId] = useState("");
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (initialUrl) setUrl(initialUrl);
    field.current?.focus();
  }, [initialUrl]);
  useEffect(() => {
    if (listing) onCount?.(listing.documents.length + listing.inherited.length);
  }, [listing]);
  if (!listing) return <EmptyState size="compact" title={error ?? "Loading Documents"} />;
  const connectors = listing.connectors;
  const blocker = url.trim() ? attachBlocker(listing, url) : null;
  const canonical = notionDocumentUrl(url);
  const chosen = connectors.some((connector) => connector.id === connectorId) ? connectorId : (connectors[0]?.id ?? "");
  const own = target.chatId === undefined ? "Named Link" : "Chat";
  const openConnectors = () => requestConnectorsSettings();
  async function submit() {
    if (!canonical || blocker || busy || readOnly) return;
    if (await attach(canonical, note.trim(), connectors.length > 1 ? chosen : undefined)) {
      setUrl("");
      setAttachNote("");
    }
  }
  return (
    <div data-documents-list className="flex flex-col gap-3">
      {!listing.documents.length && !listing.inherited.length && (
        <EmptyState size="compact" title="No Documents yet">
          Attach a Notion page the agent should know about. It reads the page only when the work depends on it.
        </EmptyState>
      )}
      {listing.documents.length > 0 && (
        <ul aria-label={`${own} Documents`} className="flex flex-col">
          {listing.documents.map((document) => (
            <DocumentRow
              key={document.url}
              document={document}
              warning={documentWarning(document, listing)}
              readOnly={readOnly}
              disabled={busy}
              onNote={(value) => void setNote(document.url, value)}
              onRemove={() => void detach(document.url)}
              onOpenConnectors={openConnectors}
            />
          ))}
        </ul>
      )}
      {listing.inherited.length > 0 && (
        <section className="flex flex-col gap-1">
          <SectionLabel as="h3">From the Named Link</SectionLabel>
          <ul aria-label="Documents from the Named Link" className="flex flex-col">
            {listing.inherited.map((document) => (
              <DocumentRow
                key={document.url}
                document={document}
                warning={documentWarning(document, listing)}
                readOnly
                disabled={busy}
                onOpenConnectors={openConnectors}
              />
            ))}
          </ul>
        </section>
      )}
      {!connectors.length && !listing.documents.length && (
        <p role="status" className="flex items-center gap-2 text-12 text-orange-ink">
          <span className="min-w-0 flex-1">Connect Notion to attach pages.</span>
          <Button variant="link" size={24} onClick={openConnectors}>
            Open Connectors
          </Button>
        </p>
      )}
      <form
        className="flex flex-col gap-2 border-t border-line pt-3"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <SectionLabel as="h3">Attach Notion page</SectionLabel>
        <Input
          ref={field}
          size={28}
          aria-label="Notion page or database URL"
          placeholder="https://www.notion.so/…"
          disabled={readOnly || busy}
          value={url}
          onChange={(event) => {
            setUrl(event.target.value);
            clearError();
          }}
        />
        <Input
          size={28}
          aria-label="Note for the agent"
          placeholder="Note for the agent (optional)"
          maxLength={MAX_NOTE}
          disabled={readOnly || busy}
          value={note}
          onChange={(event) => setAttachNote(event.target.value)}
        />
        <div className="flex items-center gap-2">
          {connectors.length > 1 && (
            <Select
              label="Notion connector"
              width={160}
              disabled={readOnly || busy}
              value={chosen}
              options={connectors.map((connector) => ({ value: connector.id, label: connector.name }))}
              onChange={setConnectorId}
            />
          )}
          <Button type="submit" size={28} className="ml-auto" disabled={readOnly || busy || !canonical || Boolean(blocker)}>
            {busy ? "Attaching…" : "Attach"}
          </Button>
        </div>
        <InlineError size={12}>{error ?? blocker}</InlineError>
        <p className="text-11 text-ink-3">
          {listing.documents.length} of {MAX_DOCUMENTS} Documents in this {own}.{readOnly && " This Chat is read-only."}
        </p>
      </form>
    </div>
  );
}
