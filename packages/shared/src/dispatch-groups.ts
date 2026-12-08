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
    const entry = agent ? native.get(agent.id) : delegatedChat(step, subchats);
    if (entry && !launches.has(entry)) launches.set(entry, index);
  }

  function position(entry: AgentEntry) {
    const started = entry.type === "subagent" ? entry.agent.startedAt : subchatStarts?.get(entry.key);
    const launch = launches.get(entry);
    const later = launch ?? (started === undefined ? -1 : steps.findIndex(({ step }) => step.startedAt !== undefined && step.startedAt > started));
    const time = started ?? (launch === undefined ? undefined : steps[launch]?.step.startedAt);
    return { at: later < 0 ? steps.length : later, time: time ?? Infinity };
  }
  const placements = [...subchats.values()].map((entry): { entry: AgentEntry; at: number; time: number } => ({ entry, ...position(entry) }));
  const parentPositions = new Map<string, ReturnType<typeof position>>();
  for (const { agent, parent } of subagentTree(subagents).rows) {
    const entry = native.get(agent.id)!;
    const place = parent ? parentPositions.get(parent)! : position(entry);
    placements.push({ entry, ...place });
    parentPositions.set(agent.id, place);
  }

  const groups = new Map<number, DispatchGroup>();
  for (const { entry, at } of placements.sort((a, b) => a.at - b.at || a.time - b.time)) {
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

function delegatedChat(step: ChatStep, subchats: ReadonlyMap<string, AgentEntry>): AgentEntry | undefined {
  if (step.source?.server !== "milagre" || step.source.name !== "delegate" || step.status === "failed" || !step.detail) return undefined;
  const end = step.detail.lastIndexOf("). Its agent carries it out");
  if (end < 0) return undefined;
  let destination: AgentEntry | undefined;
  for (const [key, entry] of subchats) {
    if (step.detail.endsWith(` (Chat ${key}`, end) && key.length > (destination?.key.length ?? 0)) destination = entry;
  }
  return destination;
}
