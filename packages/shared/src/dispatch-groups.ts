import type { AgentEntry } from "./agents-pill.ts";
import type { ChatStep } from "./model.ts";
import type { ReplyPart } from "./reply-parts.ts";
import { stepSubagent } from "./subagent-identity.ts";
import { subagentTree } from "./subagent-tree.ts";

export interface DispatchGroup {
  /** Insert after this step, or after all the turn's text and steps when null. */
  afterStepId: string | null;
  /** Launch steps represented by the card and removable from the activity fold. */
  launchStepIds: string[];
  entries: AgentEntry[];
}

/**
 * Places the Agents pill entries dispatched by one turn among its replyParts. The caller scopes entries to that turn.
 * A Subchat can supply its Delegation's start time when the step's result is unavailable on the client.
 */
export function dispatchGroups(parts: readonly ReplyPart[], entries: readonly AgentEntry[], subchatStarts?: ReadonlyMap<string, number>): DispatchGroup[] {
  if (!entries.length) return [];
  const subagents = entries.flatMap((entry) => (entry.type === "subagent" ? [entry.agent] : []));
  const steps = parts.flatMap((part, section) => (part.type === "steps" ? part.steps.map((step) => ({ step, section })) : []));
  const tailSection = parts.at(-1)?.type === "steps" ? parts.length - 1 : parts.length;
  const launches = new Map<AgentEntry, number>();
  const native = new Map(entries.filter((entry) => entry.type === "subagent").map((entry) => [entry.key, entry]));
  const subchats = new Map(entries.filter((entry) => entry.type === "subchat").map((entry) => [entry.key, entry]));
  for (const [index, { step }] of steps.entries()) {
    const agent = stepSubagent(step, subagents);
    const entry = agent ? native.get(agent.id) : subchats.get(delegatedChat(step) ?? "");
    if (entry && !launches.has(entry)) launches.set(entry, index);
  }

  function position(entry: AgentEntry) {
    const started = entry.type === "subagent" ? entry.agent.startedAt : subchatStarts?.get(entry.key);
    const later = launches.get(entry) ?? (started === undefined ? -1 : steps.findIndex(({ step }) => step.startedAt !== undefined && step.startedAt > started));
    return later < 0 ? steps.length : later;
  }
  const placements: { entry: AgentEntry; at: number }[] = [...subchats.values()].map((entry) => ({ entry, at: position(entry) }));
  const parentPositions = new Map<string, number>();
  for (const { agent, parent } of subagentTree(subagents).rows) {
    const entry = native.get(agent.id)!;
    const at = parent ? parentPositions.get(parent)! : position(entry);
    placements.push({ entry, at });
    parentPositions.set(agent.id, at);
  }

  const groups = new Map<number, DispatchGroup>();
  for (const { entry, at } of placements.sort((a, b) => a.at - b.at)) {
    const anchor = steps[at];
    const section = anchor?.section ?? tailSection;
    let group = groups.get(section);
    if (!group) {
      group = { afterStepId: anchor?.step.id ?? null, launchStepIds: [], entries: [] };
      groups.set(section, group);
    }
    group.entries.push(entry);
    const launch = launches.get(entry);
    if (launch !== undefined) group.launchStepIds.push(steps[launch]!.step.id);
  }
  return [...groups.values()];
}

function delegatedChat(step: ChatStep): string | undefined {
  if (step.source?.server !== "milagre" || step.source.name !== "delegate" || step.status === "failed") return undefined;
  return step.detail?.match(/\(Chat ([^\n]+?#\d+)\)\./)?.[1];
}
