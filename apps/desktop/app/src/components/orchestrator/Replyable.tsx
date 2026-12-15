import type { ReactNode } from "react";
import { ArrowTurnBackwardIcon } from "@hugeicons/core-free-icons";
import type { MessageReaction } from "@milagre/shared/orchestrator-reactions";
import { IconButton } from "../primitives/Button";
import { ReactButton, ReactionChips } from "./Reactions";

/** A bubble with React and Reply beside it, shown on hover and when focused, and the emoji on it underneath. */
export function Replyable({
  end = false,
  onReply,
  reactions,
  onReact,
  children,
}: {
  end?: boolean;
  onReply: () => void;
  reactions?: readonly MessageReaction[];
  /** Puts the owner's emoji on the message, or takes it off with null; left out while it isn't saved yet. */
  onReact?: (emoji: string | null) => void;
  children: ReactNode;
}) {
  const reply = (
    <IconButton
      label="Reply"
      icon={ArrowTurnBackwardIcon}
      size={24}
      onClick={onReply}
      className="shrink-0 opacity-0 transition-opacity group-hover/reply:opacity-100 focus-visible:opacity-100"
    />
  );
  const react = onReact && <ReactButton end={end} reactions={reactions} onReact={onReact} />;
  const row = (
    <div className={`group/reply flex max-w-full items-center gap-1 ${end ? "justify-end" : "justify-start"}`}>
      {end && reply}
      {end && react}
      {children}
      {!end && react}
      {!end && reply}
    </div>
  );
  if (!onReact || !reactions?.length) return row;
  return (
    <div className="flex max-w-full flex-col gap-1">
      {row}
      <ReactionChips end={end} reactions={reactions} onReact={onReact} />
    </div>
  );
}
