import { useRef, useState } from "react";
import { MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import type { IdeaAction, OrchestratorIdea } from "@milagre/shared/orchestrator-ideas";
import { resolveIdea } from "../../lib/orchestrator-store";
import { undoHistory } from "../../lib/undo-history";
import { Button, IconButton } from "../primitives/Button";
import { MenuRow, Popover } from "../primitives/Popover";
import { ANGELO_COLUMN } from "./BriefCard";

const SETTLED: Record<Exclude<OrchestratorIdea["status"], "open">, string> = {
  accepted: "Doing it",
  dismissed: "Not now",
  later: "I'll ask again tomorrow",
  never: "Won't suggest this again",
};

/** What the owner can do with an idea under Angelo's message: Do it, Not now or more while it's open, Undo once answered. */
export function IdeaActions({ messageId, idea }: { messageId: string; idea: OrchestratorIdea }) {
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const act = (action: IdeaAction) => {
    setMenu(false);
    setBusy(true);
    resolveIdea(messageId, action)
      .catch((error: Error) => undoHistory.notify(error.message))
      .finally(() => setBusy(false));
  };
  if (idea.status !== "open")
    return (
      <div data-idea-actions className={`flex ${ANGELO_COLUMN} items-center gap-1.5 self-start`}>
        <span className="text-12 text-ink-3">{SETTLED[idea.status]}</span>
        <Button variant="ghost" size={24} disabled={busy} data-idea-action="undo" onClick={() => act("undo")}>
          Undo
        </Button>
      </div>
    );
  return (
    <div data-idea-actions className={`flex ${ANGELO_COLUMN} items-center gap-1.5 self-start`}>
      <Button size={24} disabled={busy} data-idea-action="accept" onClick={() => act("accept")}>
        Do it
      </Button>
      <Button variant="secondary" size={24} disabled={busy} data-idea-action="dismiss" onClick={() => act("dismiss")}>
        Not now
      </Button>
      <IconButton
        ref={more}
        size={24}
        label="More"
        icon={MoreHorizontalIcon}
        disabled={busy}
        aria-expanded={menu}
        data-idea-action="more"
        onClick={() => setMenu((open) => !open)}
      />
      {menu && (
        <Popover anchor={more} align="start" label="More" onClose={() => setMenu(false)} width={220}>
          <MenuRow title="Ask me tomorrow" data-idea-action="later" onClick={() => act("later")} />
          <MenuRow title="Don't suggest like this" data-idea-action="never" onClick={() => act("never")} />
        </Popover>
      )}
    </div>
  );
}
