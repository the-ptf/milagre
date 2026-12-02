import { createContext, use, useEffect } from "react";
import { formatElapsed } from "@milagre/shared/display-clock";
import { subagentOutcome } from "@milagre/shared/subagent-glance";
import { stepSubagent, subagentIdentity, subagentState } from "@milagre/shared/subagent-identity";
import type { ChatStep, ModelProvider, Subagent } from "../../model";
import { useDisplayNow } from "../../lib/display-clock";
import { useStepTitleSweep } from "../../lib/step-sweep";
import { CODE_CHIP } from "../markdown/Markdown";
import { SweepText } from "../primitives/SweepText";
import { SubagentMark } from "./SubagentFace";

type Scope = { chatKey: string | null; agents: readonly Subagent[]; provider?: ModelProvider };

/** The open Chat's subagents, so a tool call that started one can show it. */
export const StepSubagents = createContext<Scope | null>(null);

const OPEN_SUBAGENT = "milagre:open-subagent";

/** Opens the Subagents panel of `chatKey` on one subagent. */
export function openSubagent(chatKey: string, id: string) {
  window.dispatchEvent(new CustomEvent(OPEN_SUBAGENT, { detail: { chatKey, id } }));
}

export function useOpenSubagent(chatKey: string | null | undefined, onOpen: (id: string) => void) {
  useEffect(() => {
    if (!chatKey) return;
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<{ chatKey: string; id: string }>).detail;
      if (detail?.chatKey === chatKey) onOpen(detail.id);
    };
    window.addEventListener(OPEN_SUBAGENT, listener);
    return () => window.removeEventListener(OPEN_SUBAGENT, listener);
  }, [chatKey, onOpen]);
}

export function useStepSubagent(step: ChatStep): { agent: Subagent; scope: Scope } | undefined {
  const scope = use(StepSubagents);
  const agent = scope ? stepSubagent(step, scope.agents) : undefined;
  return agent && scope ? { agent, scope } : undefined;
}

/** A tool call that started a subagent, drawn as that subagent: who it is, its task, where it is and for how long. */
export function SubagentStepRow({ agent, scope }: { agent: Subagent; scope: Scope }) {
  const identity = subagentIdentity(agent, scope.provider);
  const state = subagentState(agent);
  const running = state === "running";
  const now = useDisplayNow(1000, running || state === "needs");
  const sweep = useStepTitleSweep(running);
  const note =
    state === "needs"
      ? "Waiting for approval"
      : state === "failed"
        ? "Failed"
        : agent.status === "cancelled"
          ? "Stopped"
          : state === "done"
            ? subagentOutcome(agent.transcript)?.split("\n")[0]
            : undefined;
  const label = [identity.name, identity.role, agent.title].filter(Boolean).join(" ");
  return (
    <div
      data-slot="step"
      data-subagent-step={state}
      data-status={running || state === "needs" ? "running" : state === "failed" ? "failed" : "done"}
      className="min-w-0"
    >
      <button
        type="button"
        aria-label={`${label}${note ? `, ${note}` : running ? ", running" : ""}. Open in Subagents`}
        disabled={!scope.chatKey}
        onClick={() => scope.chatKey && openSubagent(scope.chatKey, agent.id)}
        className="relative isolate flex h-6 w-full min-w-0 items-center gap-2 rounded-control px-[var(--row-inset,0px)] text-left text-12 text-ink-2 transition-colors before:absolute before:inset-y-0 before:-inset-x-[var(--row-bleed,13px)] before:-z-10 before:rounded-control before:transition-colors hover:text-ink hover:before:bg-hover"
      >
        <span aria-hidden className="flex size-3.5 shrink-0 items-center justify-center">
          <SubagentMark identity={identity} size={14} />
        </span>
        <SweepText running={sweep.running} className="min-w-0 flex-1 truncate">
          <span className={sweep.className}>{identity.name} </span>
          {identity.role && <code className={`${CODE_CHIP} ${sweep.className ?? ""}`}>{identity.role}</code>}
          <span className={sweep.className}>
            {identity.role ? " " : ""}
            {agent.title}
          </span>
        </SweepText>
        {note && (
          <span className={`max-w-[40%] shrink truncate text-11 ${state === "needs" ? "text-orange-ink" : state === "failed" ? "text-red-ink" : "text-ink-3"}`}>
            {note}
          </span>
        )}
        <span className="min-w-10 shrink-0 text-right text-11 text-ink-3 tabular-nums">{formatElapsed((agent.endedAt ?? now) - agent.startedAt)}</span>
      </button>
    </div>
  );
}
