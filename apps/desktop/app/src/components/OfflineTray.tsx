import { useEffect, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { AlertCircleIcon, Attachment01Icon, Cancel01Icon, Clock01Icon, Image01Icon, LaptopIcon } from "@hugeicons/core-free-icons";
import type { AgentSession } from "@milagre/shared/model";
import { computerOfKey } from "@milagre/shared/chat-scopes";
import { canCancelOutbox, taskRecoveryTarget, type RecoveryTarget, type OutboxItem } from "@milagre/shared/outbox";
import { outbox, outboxChat, useOutbox } from "../lib/outbox";
import Tooltip from "./primitives/Tooltip";

export function useOfflineTray(owner: string | undefined, sessionId: number | null, offline: boolean, chat?: AgentSession) {
  const snapshot = useOutbox();
  const items = owner
    ? snapshot.items.flatMap((item) => {
        const recovery = taskRecoveryTarget(item, computerOfKey(owner), owner, chat);
        return recovery || (item.owner === owner && outboxChat(item) === sessionId && item.status !== "sent") ? [{ item, recovery }] : [];
      })
    : [];
  return { items, error: snapshot.error, loaded: snapshot.loaded, shown: offline || items.length > 0 || Boolean(snapshot.error && owner) };
}

export function OfflineTray({
  chat,
  owner,
  sessionId,
  computerName,
  offline,
  chip = true,
  detail,
}: {
  chat?: AgentSession;
  owner: string;
  sessionId: number | null;
  computerName: string;
  offline: boolean;
  chip?: boolean;
  detail?: string;
}) {
  const { items, error: storageError, loaded } = useOfflineTray(owner, sessionId, offline, chat);
  const [error, setError] = useState("");
  const act = (work: Promise<unknown>) => {
    setError("");
    void work.catch((failure: Error) => setError(failure.message));
  };
  const delivered = useOutbox().items.filter((item) => item.owner === owner && item.status === "sent" && outboxChat(item) === sessionId);
  useEffect(() => {
    for (const item of delivered) void outbox.remove(item.id).catch(() => {});
  }, [delivered.map((item) => item.id).join()]);
  const message = storageError || error;
  return (
    <div data-offline-tray className="flex flex-col">
      {message && (
        <p role="alert" className="flex items-center gap-2 px-2.5 pt-1.5 pb-1 text-12 text-orange-ink">
          <span className="min-w-0 flex-1">{message}</span>
          {storageError && loaded && (
            <button type="button" onClick={() => act(outbox.retryStorage())} className="shrink-0 rounded-control px-2 py-0.5 font-medium hover:bg-hover-2">
              Retry saving
            </button>
          )}
        </p>
      )}
      {items.length > 0 && (
        <ul className="flex flex-col pt-0.5" aria-label={`Waiting for ${computerName}`}>
          {items.map(({ item, recovery }) => (
            <TrayRow key={item.id} item={item} recovery={recovery} onAct={act} />
          ))}
        </ul>
      )}
      {offline && chip && (
        <div className="flex px-1 pt-0.5 pb-1.5">
          <Tooltip label={detail ?? `${computerName} is offline`} side="top" align="start" wrap>
            <span data-offline-chip className="flex h-6 max-w-full items-center gap-1.5 rounded-chip bg-field px-2 text-12">
              <HugeiconsIcon icon={LaptopIcon} size={13} strokeWidth={1.8} color="currentColor" className="shrink-0 text-ink-2" />
              <span className="truncate font-medium text-ink">{computerName}</span>
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-ink-4" />
              <span className="shrink-0 text-ink-3">offline</span>
            </span>
          </Tooltip>
        </div>
      )}
    </div>
  );
}

function TrayRow({ item, recovery, onAct }: { item: OutboxItem; recovery?: RecoveryTarget; onAct: (work: Promise<unknown>) => void }) {
  const failed = item.status === "failed";
  const images = item.attachments.filter((file) => file.imageId);
  const files = item.attachments.filter((file) => !file.imageId);
  const attachment = images.length ? images : files;
  const status = recovery ? "Unsent in the previous task Chat" : failed ? item.error : item.status === "sending" ? "Sending…" : "";
  const retry = failed && item.phase !== "creating" ? (item.phase === "dispatching" ? "Check delivery" : "Retry") : null;
  return (
    <li data-offline-message={item.id} data-outbox-state={item.status} className="group flex items-start gap-2.5 rounded-card px-2.5 py-2 hover:bg-hover">
      <span className="flex h-[18px] shrink-0 items-center text-orange-ink">
        <HugeiconsIcon icon={failed ? AlertCircleIcon : Clock01Icon} size={14} strokeWidth={2} color="currentColor" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-13 leading-[18px] break-words whitespace-pre-wrap text-ink">{item.request.body.trim() || "Attachments"}</p>
        {(attachment.length > 0 || status) && (
          <p className={`mt-0.5 flex min-w-0 items-center gap-1 text-12 leading-4 ${failed ? "text-orange-ink" : "text-ink-3"}`}>
            {attachment.length > 0 && (
              <>
                <HugeiconsIcon icon={images.length ? Image01Icon : Attachment01Icon} size={12} strokeWidth={1.8} color="currentColor" className="shrink-0" />
                <span className="min-w-0 truncate">
                  {attachment.length === 1 ? attachment[0]!.name : `${attachment.length} ${images.length ? "images" : "files"}`}
                  {images.length && files.length ? ` + ${files.length} file${files.length === 1 ? "" : "s"}` : ""}
                </span>
                {status && <span className="shrink-0">·</span>}
              </>
            )}
            {status && <span className={failed ? "min-w-0" : "shrink-0"}>{status}</span>}
          </p>
        )}
      </div>
      {retry && (
        <button
          type="button"
          data-offline-retry={item.id}
          onClick={() => onAct(recovery ? outbox.recover(item.id, recovery) : outbox.retry(item.id))}
          className="-my-0.5 shrink-0 rounded-control px-2 py-0.5 text-12 font-medium text-ink-2 transition-colors hover:bg-hover-2 hover:text-ink"
        >
          {recovery ? "Send to this Chat" : retry}
        </button>
      )}
      {canCancelOutbox(item) && (
        <Tooltip label="Cancel message" side="top" align="end">
          <button
            type="button"
            aria-label="Cancel message"
            data-offline-cancel={item.id}
            onClick={() => onAct(outbox.remove(item.id))}
            className="-my-0.5 flex size-[22px] shrink-0 items-center justify-center rounded-control text-ink-3 transition-colors hover:bg-hover-2 hover:text-ink"
          >
            <HugeiconsIcon icon={Cancel01Icon} size={14} strokeWidth={1.8} />
          </button>
        </Tooltip>
      )}
    </li>
  );
}
