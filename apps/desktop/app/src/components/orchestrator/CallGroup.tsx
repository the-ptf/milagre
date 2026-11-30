import { useState } from "react";
import { Call02Icon } from "@hugeicons/core-free-icons";
import type { OrchestratorMessage } from "@milagre/shared/orchestrator";
import { callLength } from "@milagre/shared/orchestrator-voice";
import { Dialog } from "../primitives/Dialog";
import { Icon } from "../primitives/Icon";
import { TranscriptDivider } from "../primitives/TranscriptDivider";

/** A voice call in the thread: one divider line, like a model switch, that opens what was said in a dialog. */
export function CallGroup({ messages, name }: { messages: readonly OrchestratorMessage[]; name: string }) {
  const [open, setOpen] = useState(false);
  const first = messages[0];
  const duration = callLength(messages);
  const said = messages.filter((message) => message.text.trim() && message.role !== "event");
  return (
    <TranscriptDivider data-thread-call label={`Call with ${name} · ${duration}`}>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        className="relative -mx-2 flex items-center gap-1.5 rounded-control px-2 py-0.5 transition-colors duration-fast before:absolute before:-inset-y-1 before:inset-x-0 hover:bg-hover hover:text-ink"
      >
        <Icon icon={Call02Icon} size={12} />
        <span>Call with {name}</span>
        <span className="text-ink-3">· {duration}</span>
      </button>
      {open && (
        <Dialog
          data-call-transcript
          title={`Call with ${name}`}
          description={`${duration} · ${new Date(first?.at ?? 0).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`}
          onClose={() => setOpen(false)}
          width={520}
        >
          <div className="mt-3 flex flex-col gap-3">
            {said.map((message) => (
              <p key={message.id} className="text-14 leading-6 text-ink-2">
                <span className="font-medium text-ink">{message.role === "user" ? "You" : name}</span>
                <br />
                {message.text}
              </p>
            ))}
          </div>
        </Dialog>
      )}
    </TranscriptDivider>
  );
}
