import { UI_COPY } from "@milagre/shared/model-copy";
import { useRef, useState } from "react";
import { Cancel01Icon, MoreHorizontalIcon, Settings01Icon } from "@hugeicons/core-free-icons";
import { chatKey as sessionChatKey } from "@milagre/shared/agent-runs";
import { requestAngeloSettings } from "../../lib/angelo-settings-request";
import { MenuRow, Popover } from "../primitives/Popover";
import { runChatMeta } from "@milagre/shared/routines";
import { IconButton } from "../primitives/Button";
import { useRoutines } from "../../lib/routines";
import { taskForChat } from "../../lib/orchestrator-board";
import { useOrchestrator } from "../../lib/orchestrator-store";
import { OrchestratorTaskHeader } from "../orchestrator/OrchestratorTaskHeader";

function AssistantChatMenu({ name }: { name: string }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton
        ref={trigger}
        label={UI_COPY.chatActions}
        icon={MoreHorizontalIcon}
        side="bottom"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      />
      {open && (
        <Popover anchor={trigger} label={UI_COPY.chatActions} onClose={() => setOpen(false)}>
          <MenuRow
            icon={Settings01Icon}
            title={`${name} settings`}
            onClick={() => {
              setOpen(false);
              requestAngeloSettings();
            }}
          />
        </Popover>
      )}
    </>
  );
}

export function RunChatHeader({
  chatKey,
  title,
  branch,
  onClose,
  running = false,
}: {
  chatKey: string;
  title: string;
  branch?: string;
  onClose: () => void;
  running?: boolean;
}) {
  const { routines } = useRoutines();
  const { tasks, assistant, settings } = useOrchestrator();
  const task = taskForChat(tasks, chatKey);
  if (task) return <OrchestratorTaskHeader task={task} title={title} chatKey={chatKey} running={running} onClose={onClose} />;
  const run = routines.flatMap((routine) => routine.runs).find((entry) => entry.chatId === chatKey);
  return (
    <header data-run-chat-header={chatKey} className="flex shrink-0 items-center gap-3 border-b border-line py-2 pr-2 pl-4">
      <div className="grid min-w-0 flex-1 gap-0.5">
        <h2 className="truncate text-15 font-semibold text-ink">{title}</h2>
        <p data-run-chat-meta className="truncate text-12 text-ink-3">
          {run ? runChatMeta(run, branch) : (branch ?? "")}
        </p>
      </div>
      {assistant && sessionChatKey(assistant.projectPath, assistant.sessionId) === chatKey && <AssistantChatMenu name={settings.name} />}
      <IconButton label="Close" icon={Cancel01Icon} side="bottom" data-run-chat-close onClick={onClose} />
    </header>
  );
}
