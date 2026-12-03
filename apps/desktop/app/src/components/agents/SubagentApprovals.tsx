import { useState } from "react";
import { ipcErrorMessage } from "@milagre/shared/result";
import { subagentIdentity } from "@milagre/shared/subagent-identity";
import type { ModelProvider, PermissionDecision, Subagent } from "../../model";
import { bridgeForKey } from "../../lib/computer-bridge";
import { InlineError } from "../primitives/InlineError";
import { PermissionCard } from "./PermissionCard";
import { SubagentFace } from "./SubagentFace";

/** What the panel's subagents wait on you for, each with its own Deny and Allow, above the list. */
export function SubagentApprovals({ chatKey, agents, provider }: { chatKey?: string | null; agents: Subagent[]; provider?: ModelProvider }) {
  const [sent, setSent] = useState<ReadonlySet<string>>(() => new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const asks = agents.flatMap((agent) => {
    const request = agent.approvals?.find((approval) => !sent.has(approval.requestId));
    return request ? [{ agent, request }] : [];
  });
  if (!asks.length || !chatKey) return null;
  const answer = async (requestId: string, decision: PermissionDecision) => {
    setSent((current) => new Set(current).add(requestId));
    try {
      const accepted = await bridgeForKey(chatKey).respondToPermission(chatKey, requestId, decision);
      if (!accepted) throw new Error("This approval is no longer pending. Refresh the Chat.");
    } catch (error) {
      setErrors((current) => ({ ...current, [requestId]: ipcErrorMessage(error) }));
      setSent((current) => {
        const next = new Set(current);
        next.delete(requestId);
        return next;
      });
    }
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
            <InlineError size={12} className="px-2 pb-1">
              {errors[request.requestId]}
            </InlineError>
            <PermissionCard
              request={request}
              waiting={0}
              answering={null}
              defaultOpen={false}
              onAnswer={(decision) => void answer(request.requestId, decision)}
            />
          </li>
        ))}
      </ul>
    </li>
  );
}
