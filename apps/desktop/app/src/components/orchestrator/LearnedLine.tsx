import { BrainIcon, Cancel01Icon } from "@hugeicons/core-free-icons";
import type { OrchestratorLearned, OrchestratorMessage } from "@milagre/shared/orchestrator";
import { useOrchestratorNames } from "../../lib/orchestrator-names";
import { undoLearned } from "../../lib/orchestrator-store";
import { undoHistory } from "../../lib/undo-history";
import { IconButton } from "../primitives/Button";
import { Icon } from "../primitives/Icon";
import { Fold } from "./WorkingLine";

const VERB: Record<OrchestratorLearned["change"], string> = { add: "Remembered", update: "Updated", forget: "Forgot" };

const lead = (
  <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-full bg-field text-ink-2">
    <Icon icon={BrainIcon} size={12} />
  </span>
);

/** One note the Orchestrator learned, with where it applies and, on hover, a way to take it back. */
function Lesson({ message, entry, verb }: { message: OrchestratorMessage; entry: OrchestratorLearned; verb: boolean }) {
  const { projectName } = useOrchestratorNames();
  const project = entry.project ? projectName(entry.project) : null;
  return (
    <span className="group/lesson flex h-6 min-w-0 flex-1 items-center gap-2">
      {verb && <span className="shrink-0 text-ink-3">{VERB[entry.change]}</span>}
      <span className="min-w-0 truncate">{entry.text}</span>
      {project && <span className="shrink-0 rounded-full bg-field px-1.5 text-11 text-ink-3">{project}</span>}
      <IconButton
        size={20}
        label={entry.change === "forget" ? "Keep this note" : "Forget this"}
        icon={Cancel01Icon}
        className="shrink-0 opacity-0 transition-opacity group-hover/lesson:opacity-100 focus-visible:opacity-100"
        onClick={() => void undoLearned(message.id, entry.id).catch((error: Error) => undoHistory.notify(error.message))}
      />
    </span>
  );
}

/**
 * What the Orchestrator learned from the owner's message, as one line like a turn's tool calls: "Remembered: …", or
 * "Remembered 3 things" opened to list each. Hovering a note offers to forget just that one.
 */
export function LearnedLine({ message }: { message: OrchestratorMessage }) {
  const [only] = message.learned;
  return (
    <div data-orchestrator-learned className="mt-1 flex min-w-0 flex-col px-1 text-12 text-ink-2">
      {message.learned.length === 1 && only ? (
        <p className="flex min-w-0 items-center gap-2">
          {lead}
          <span className="shrink-0">{VERB[only.change]}:</span>
          <Lesson message={message} entry={only} verb={false} />
        </p>
      ) : (
        <Fold lead={lead} label={message.text}>
          {message.learned.map((entry) => (
            <p key={`${entry.change}-${entry.id}`} className="flex min-w-0 pl-1.5">
              <Lesson message={message} entry={entry} verb />
            </p>
          ))}
        </Fold>
      )}
    </div>
  );
}
