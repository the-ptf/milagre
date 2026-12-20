import type { ReactNode } from "react";
import { ArrowTurnBackwardIcon } from "@hugeicons/core-free-icons";
import { IconButton } from "../primitives/Button";

/** A bubble with its Reply button beside it, shown on hover and when focused. */
export function Replyable({ end = false, onReply, children }: { end?: boolean; onReply: () => void; children: ReactNode }) {
  const button = (
    <IconButton
      label="Reply"
      icon={ArrowTurnBackwardIcon}
      size={24}
      onClick={onReply}
      className="shrink-0 opacity-0 transition-opacity group-hover/reply:opacity-100 focus-visible:opacity-100"
    />
  );
  return (
    <div className={`group/reply flex max-w-full items-center gap-1 ${end ? "justify-end" : "justify-start"}`}>
      {end && button}
      {children}
      {!end && button}
    </div>
  );
}
