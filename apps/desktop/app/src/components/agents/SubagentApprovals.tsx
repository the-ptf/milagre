import { useState } from "react";
import { subagentIdentity } from "@milagre/shared/subagent-identity";
import type { ModelProvider, PermissionDecision, Subagent } from "../../model";
import { bridgeForKey } from "../../lib/computer-bridge";
import { PermissionCard } from "./PermissionCard";
import { SubagentFace } from "./SubagentFace";

/** What the panel's subagents wait on you for, each with its own Deny and Allow, above the list. */
export function SubagentApprovals({ chatKey, agents, provider }: { chatKey?: string | null; agents: Subagent[]; provider?: ModelProvider }) {
  const [sent, setSent] = useState<ReadonlySet<string>>(() => new Set());
  const asks = agents.flatMap((agent) => {
    const request = agent.approvals?.find((approval) => !sent.has(approval.requestId));
    return request ? [{ agent, request }] : [];
  });
  if (!asks.length || !chatKey) return null;
  const forget = (requestId: string) => setSent((current) => new Set([...current].filter((id) => id !== requestId)));
  const answer = (requestId: string, decision: PermissionDecision) => {
    setSent((current) => new Set(current).add(requestId));
    void bridgeForKey(chatKey)
      .respondToPermission(chatKey, requestId, decision)
      .then(
        (accepted) => accepted || forget(requestId),
        () => forget(requestId),
      );
  };
  return (
    <li data-subagent-approvals className="list-none px-1 pb-1">
      <ul className="flex flex-col gap-2">
        {asks.map(({ agent, request }) => (
          <li key={request.requestId} className="rounded-card bg-orange-tint p-1">
            <div className="flex items-center gap-2 px-2 py-1.5 text-12 font-medium text-orange-ink">
              <SubagentFace agent={agent} provider={provider} size={20} mark={false} />
              <span className="truncate">
                {agent.title} · {subagentIdentity(agent, provider).name}
              </span>
            </div>
            <PermissionCard request={request} waiting={0} answering={null} defaultOpen={false} onAnswer={(decision) => answer(request.requestId, decision)} />
          </li>
        ))}
      </ul>
    </li>
  );
}
