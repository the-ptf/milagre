import { useState } from "react";
import { Delete02Icon, File02Icon, Link01Icon } from "@hugeicons/core-free-icons";
import type { ChatDocument } from "@milagre/shared/chat-documents";
import { MAX_NOTE } from "@milagre/shared/chat-documents";
import { buttonClass, IconButton } from "../primitives/Button";
import { Icon } from "../primitives/Icon";
import { Input } from "../primitives/Field";
import { documentLabel, type DocumentWarning } from "../../lib/documents";

export function DocumentRow({
  document,
  warning,
  readOnly,
  disabled,
  onNote,
  onRemove,
  onOpenConnectors,
}: {
  document: ChatDocument;
  warning: DocumentWarning | null;
  readOnly: boolean;
  disabled: boolean;
  onNote?: (note: string) => void;
  onRemove?: () => void;
  onOpenConnectors: () => void;
}) {
  const [note, setNote] = useState(document.note ?? "");
  const [saved, setSaved] = useState(document.note ?? "");
  if ((document.note ?? "") !== saved) {
    setSaved(document.note ?? "");
    setNote(document.note ?? "");
  }
  const editable = Boolean(onNote) && !readOnly;
  return (
    <li data-document-row className="flex flex-col gap-1.5 rounded-control p-2 hover:bg-hover">
      <div className="flex items-center gap-2">
        <Icon icon={File02Icon} size={14} className="shrink-0 text-ink-3" />
        <span className="min-w-0 flex-1 truncate text-13 font-medium" title={document.url}>
          {documentLabel(document)}
        </span>
        <a
          href={document.url}
          target="_blank"
          rel="noreferrer"
          aria-label={`Open ${documentLabel(document)} in Notion`}
          className={`${buttonClass({ variant: "quiet", size: 24 })} px-1.5`}
        >
          <Icon icon={Link01Icon} size={12} />
        </a>
        {onRemove && (
          <IconButton
            label={`Remove ${documentLabel(document)}`}
            icon={Delete02Icon}
            size={24}
            variant="danger-ghost"
            disabled={readOnly || disabled}
            onClick={onRemove}
          />
        )}
      </div>
      {onNote ? (
        <Input
          size={28}
          aria-label={`Note for ${documentLabel(document)}`}
          placeholder="Note for the agent: when does it matter?"
          maxLength={MAX_NOTE}
          disabled={!editable || disabled}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          onBlur={() => {
            if (note.trim() !== saved.trim()) onNote(note.trim());
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
      ) : (
        document.note && <p className="px-0.5 text-12 text-ink-3 break-words">{document.note}</p>
      )}
      {warning && (
        <p role="status" className="flex items-center gap-2 text-12 text-orange-ink">
          <span className="min-w-0 flex-1">
            {warning === "no-connector"
              ? "No Notion connector is connected, so the agent can't open it."
              : "Notion didn't give access to this page. Share it with the connector."}
          </span>
          <button type="button" onClick={onOpenConnectors} className={buttonClass({ variant: "link", size: 24 })}>
            Open Connectors
          </button>
        </p>
      )}
    </li>
  );
}
