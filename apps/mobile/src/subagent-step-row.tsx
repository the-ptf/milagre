import { createContext, use, useMemo, type ReactNode } from "react";
import { router } from "expo-router";
import { UserMultipleIcon } from "@hugeicons/core-free-icons";
import { formatElapsed } from "@milagre/shared/display-clock";
import type { ChatStep, ModelProvider, Subagent } from "@milagre/shared/model";
import { subagentOutcome } from "@milagre/shared/subagent-glance";
import { stepSubagent, subagentIdentity, subagentState } from "@milagre/shared/subagent-identity";
import { ActivityItem } from "./activity-item";
import { useDisplayValue } from "./display-clock";
import { SubagentMark } from "./subagent-face";

type Scope = { agents: readonly Subagent[]; provider?: ModelProvider; onOpen: (id: string) => void };

/** The open Chat's subagents, so a tool call that started one can show it. */
export const StepSubagents = createContext<Scope | null>(null);

/** Lets the transcript of Chat `id` draw its subagent tool calls as subagents that open in the Subagents sheet. */
export function ChatStepSubagents({ id, agents, provider, children }: { id?: number; agents?: Subagent[]; provider?: ModelProvider; children: ReactNode }) {
  const value = useMemo(
    () =>
      agents?.length && id != null
        ? { agents, provider, onOpen: (agent: string) => router.push({ pathname: "/agents", params: { id: String(id), agent } }) }
        : null,
    [agents, id, provider],
  );
  return <StepSubagents value={value}>{children}</StepSubagents>;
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
  const live = state === "running" || state === "needs";
  const duration = useDisplayValue(1000, (now) => formatElapsed((agent.endedAt ?? now) - agent.startedAt), live);
  const outcome = agent.status === "cancelled" ? "Stopped" : state === "done" ? subagentOutcome(agent.transcript)?.split("\n")[0] : undefined;
  return (
    <ActivityItem
      title={[identity.name, identity.role && `\`${identity.role}\``, agent.title].filter(Boolean).join(" ")}
      icon={UserMultipleIcon}
      leading={<SubagentMark identity={identity} size={16} />}
      summary={outcome}
      duration={duration}
      state={state === "needs" ? "waiting" : state === "failed" ? "failed" : state === "running" ? "running" : "idle"}
      status={state === "needs" ? "Waiting for approval" : undefined}
      onPress={() => scope.onOpen(agent.id)}
    />
  );
}
