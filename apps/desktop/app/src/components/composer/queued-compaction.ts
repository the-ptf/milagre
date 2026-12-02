import { compactionContext } from "@milagre/shared/compaction";
import type { ChatMessage } from "../../model";
import type { QueueControls } from "../QueuedMessages";

/** The composer's Compact button state: compacting now, or waiting in the queue with a way to cancel it. */
export function queuedCompaction(messages: ChatMessage[], queue: QueueControls | undefined) {
  const queued = queue?.items.find((item) => Boolean(compactionContext(item)));
  return {
    compacting: compactionContext(messages.findLast((message) => compactionContext(message)))?.status === "preparing",
    compactQueued: Boolean(queued),
    onCancelCompact: () => {
      if (queued) queue?.onRemove(queued.id);
    },
  };
}
