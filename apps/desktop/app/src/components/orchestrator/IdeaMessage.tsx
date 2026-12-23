import { useRef, useState, type ReactNode } from "react";
import { MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import type { OrchestratorMessage } from "@milagre/shared/orchestrator";
import { ideaLabel, type IdeaAction, type OrchestratorIdea } from "@milagre/shared/orchestrator-ideas";
import { resolveIdea } from "../../lib/orchestrator-store";
import { undoHistory } from "../../lib/undo-history";
import { Button, IconButton } from "../primitives/Button";
import { MenuRow, Popover } from "../primitives/Popover";
import { ANGELO_COLUMN, BUBBLE } from "./BriefCard";
import { PromptDisclosure } from "./PromptDisclosure";
import { Replyable } from "./Replyable";
import { ProjectIcon, type CardEnv } from "./TaskCards";

const SETTLED: Record<OrchestratorIdea["status"], string> = {
  open: "",
  accepted: "Doing it",
  dismissed: "Not now",
  later: "I'll ask again tomorrow",
  never: "Won't suggest this again",
};

function useResolve(messageId: string) {
  const [busy, setBusy] = useState(false);
  const act = (action: IdeaAction) => {
    setBusy(true);
    resolveIdea(messageId, action)
      .catch((error: Error) => undoHistory.notify(error.message))
      .finally(() => setBusy(false));
  };
  return { busy, act };
}

function MoreMenu({ busy, act }: { busy: boolean; act: (action: IdeaAction) => void }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const pick = (action: IdeaAction) => {
    setOpen(false);
    act(action);
  };
  return (
    <>
      <IconButton
        ref={anchor}
        size={24}
        label="More"
        icon={MoreHorizontalIcon}
        disabled={busy}
        aria-expanded={open}
        data-idea-action="more"
        className="-my-1 -mr-1.5 shrink-0"
        onClick={() => setOpen((shown) => !shown)}
      />
      {open && (
        <Popover anchor={anchor} align="end" label="More" onClose={() => setOpen(false)} width={220}>
          <MenuRow title="Ask me tomorrow" data-idea-action="later" onClick={() => pick("later")} />
          <MenuRow title="Don't suggest like this" data-idea-action="never" onClick={() => pick("never")} />
        </Popover>
      )}
    </>
  );
}

/**
 * An idea as one of Angelo's messages: what it came after and ⋯ on top, then the Project's icon beside the work, the
 * problem in one line, where it is and the brief its task would get, with Do it and Not now under it, or what the owner
 * said and Undo.
 */
export function IdeaMessage({
  message,
  idea,
  env,
  quote,
  className = "",
  onReply,
  onReact,
}: {
  message: OrchestratorMessage;
  idea: OrchestratorIdea;
  env: CardEnv;
  quote: ReactNode;
  className?: string;
  onReply: () => void;
  onReact?: (emoji: string | null) => void;
}) {
  const { busy, act } = useResolve(message.id);
  const open = idea.status === "open";
  const faded = idea.status !== "open" && idea.status !== "accepted";
  const project = idea.projectPath ? env.projectName(idea.projectPath) : "";
  return (
    <>
      <Replyable onReply={onReply} reactions={message.reactions} onReact={onReact}>
        <div data-idea={idea.id} className={`${ANGELO_COLUMN} min-w-0 bg-surface px-4 pt-2.5 pb-3 text-ink transition-shadow ${className}`} style={BUBBLE}>
          {quote}
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-12 text-ink-3">{ideaLabel(idea)}</span>
            {open && <MoreMenu busy={busy} act={act} />}
          </div>
          <div className="mt-1.5 flex items-start gap-2.5 text-[length:var(--chat-size)] leading-[1.6]">
            <ProjectIcon path={idea.projectPath} name={project} size={20} className="mt-[2px] shrink-0" />
            <div className={`flex min-w-0 flex-col ${faded ? "text-ink-3" : ""}`}>
              <span className="font-medium break-words">{idea.title}</span>
              <span className={`break-words ${faded ? "" : "text-ink-2"}`}>{message.text}</span>
              {project || idea.detail ? (
                <span className="mt-0.5 truncate text-12 leading-4 text-ink-3">{[project, idea.detail].filter(Boolean).join(" · ")}</span>
              ) : null}
              <PromptDisclosure name="brief" text={idea.brief} />
            </div>
          </div>
        </div>
      </Replyable>
      <div data-idea-actions className={`flex ${ANGELO_COLUMN} items-center gap-1.5 self-start`}>
        {open ? (
          <>
            <Button size={24} disabled={busy} data-idea-action="accept" onClick={() => act("accept")}>
              Do it
            </Button>
            <Button variant="secondary" size={24} disabled={busy} data-idea-action="dismiss" onClick={() => act("dismiss")}>
              Not now
            </Button>
          </>
        ) : (
          <>
            <span className="text-12 text-ink-3">{SETTLED[idea.status]}</span>
            <Button variant="ghost" size={24} disabled={busy} data-idea-action="undo" onClick={() => act("undo")}>
              Undo
            </Button>
          </>
        )}
      </div>
    </>
  );
}
