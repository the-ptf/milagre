import type { AgentModels, ModelProvider, Subagent } from "./model.ts";
import { providerCapabilities } from "./provider-capabilities.mjs";
import { PROVIDERS, providerName } from "./providers.mjs";
import { subagentIdentity, subagentModel, subagentState } from "./subagent-identity.ts";
import { SUBCHAT_KINDS, SUBCHAT_LABELS, type SubchatKind, type SubchatState } from "./subchat-states.ts";

/** One state word for every agent the Agents pill lists, Subchats and subagents alike, loudest first. */
export type AgentKind = SubchatKind;
export const AGENT_KINDS = SUBCHAT_KINDS;
export const AGENT_LABELS = SUBCHAT_LABELS;

export type AgentEntry =
  | { type: "subchat"; key: string; kind: AgentKind; subchat: SubchatState }
  | { type: "subagent"; key: string; kind: AgentKind; agent: Subagent };

const LIVE: readonly AgentKind[] = ["needs-you", "working", "holding", "queued"];
const FINISHED: readonly AgentKind[] = ["failed", "stopped", "done"];

export function subagentKind(agent: Pick<Subagent, "status" | "approvals">): AgentKind {
  const state = subagentState(agent);
  if (state === "needs") return "needs-you";
  if (state === "running") return "working";
  if (state === "failed") return "failed";
  return agent.status === "cancelled" ? "stopped" : "done";
}

/** The Chat's Subchats and its subagents that aren't archived, in the order they came. */
export function agentEntries(subchats: readonly SubchatState[], subagents: readonly Subagent[]): AgentEntry[] {
  return [
    ...subchats.map((subchat): AgentEntry => ({ type: "subchat", key: subchat.key, kind: subchat.kind, subchat })),
    ...subagents.filter((agent) => !agent.archived).map((agent): AgentEntry => ({ type: "subagent", key: agent.id, kind: subagentKind(agent), agent })),
  ];
}

export interface AgentsSummary {
  /** "2 need you", "1 failed", "3 working", "1 holding", "1 queued", "4 done" (stopped counts as done), in that order. */
  parts: { kind: AgentKind; text: string }[];
  /** The loudest kind present, for the pill's tone. */
  lead: AgentKind | null;
  /** Stop all's count: what is still running or waiting. */
  live: number;
  /** Archive finished's count. */
  finished: number;
}

export function agentsSummary(entries: readonly AgentEntry[]): AgentsSummary {
  const count = (kinds: readonly AgentKind[]) => entries.filter((entry) => kinds.includes(entry.kind)).length;
  const parts: AgentsSummary["parts"] = [];
  const add = (kind: AgentKind, n: number, text: string) => n > 0 && parts.push({ kind, text: `${n} ${text}` });
  const waiting = count(["needs-you"]);
  add("needs-you", waiting, waiting === 1 ? "needs you" : "need you");
  add("failed", count(["failed"]), "failed");
  add("working", count(["working"]), "working");
  add("holding", count(["holding"]), "holding");
  add("queued", count(["queued"]), "queued");
  add("done", count(["done", "stopped"]), "done");
  const lead = AGENT_KINDS.find((kind) => entries.some((entry) => entry.kind === kind)) ?? null;
  return { parts, lead, live: count(LIVE), finished: count(FINISHED) };
}

/** What the collapsed pill says: its first two parts ("2 need you · 3 working"). */
export function agentsPillLabel(summary: AgentsSummary): string {
  return summary.parts
    .slice(0, 2)
    .map((part) => part.text)
    .join(" · ");
}

/** Up to three faces for the collapsed pill: what is still live, loudest first; else the first entries. */
/** The collapsed pill's faces: only what is still live, loudest first. Once everything has ended there are none. */
export function agentsPillFaces(entries: readonly AgentEntry[], max = 3): AgentEntry[] {
  return sortAgents(entries.filter((entry) => LIVE.includes(entry.kind))).slice(0, max);
}

export function sortAgents(entries: readonly AgentEntry[]): AgentEntry[] {
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => AGENT_KINDS.indexOf(a.entry.kind) - AGENT_KINDS.indexOf(b.entry.kind) || a.index - b.index)
    .map(({ entry }) => entry);
}

/**
 * The open pill's list: everything that needs the user first, then one list sorted by state with no Subchats or
 * Subagents heading. `rest` holds top-level entries only; a subagent started by another listed one is drawn under it.
 */
export function agentsList(entries: readonly AgentEntry[]): { needsYou: AgentEntry[]; rest: AgentEntry[] } {
  const parent = nestedParent(entries);
  return {
    needsYou: entries.filter((entry) => entry.kind === "needs-you"),
    rest: sortAgents(entries.filter((entry) => entry.kind !== "needs-you" && !parent(entry))),
  };
}

/** The subagents drawn under each listed subagent in the open pill, by the parent's key, sorted by state. */
export function agentChildren(entries: readonly AgentEntry[]): Map<string, AgentEntry[]> {
  const parent = nestedParent(entries);
  const children = new Map<string, AgentEntry[]>();
  for (const entry of entries) {
    const key = entry.kind === "needs-you" ? undefined : parent(entry);
    if (key) children.set(key, [...(children.get(key) ?? []), entry]);
  }
  for (const [key, list] of children) children.set(key, sortAgents(list));
  return children;
}

function nestedParent(entries: readonly AgentEntry[]): (entry: AgentEntry) => string | undefined {
  const listed = new Set(entries.flatMap((entry) => (entry.type === "subagent" && entry.kind !== "needs-you" ? [entry.key] : [])));
  return (entry) => {
    if (entry.type !== "subagent") return undefined;
    const id = entry.agent.parentId;
    return id && id !== entry.key && listed.has(id) ? id : undefined;
  };
}

/** The first word of a row's subtitle, naming what it is: "Subchat", "Explore", "Advisor", "Subagent". */
export function agentKindWord(entry: AgentEntry): string {
  if (entry.type === "subchat") return "Subchat";
  return subagentIdentity(entry.agent).role ?? "Subagent";
}

/**
 * A row's subtitle, naming what it is first: "Subchat · Codex · GPT-5.5", "Explore · Claude · Haiku 4.5",
 * "Advisor · Codex", "Subagent · Claude". `chat` is the Subchat's own session, for its provider and last model.
 */
export function agentByline(entry: AgentEntry, provider?: ModelProvider, chat?: { provider?: ModelProvider; summary?: { lastModel?: string } }): string {
  const word = agentKindWord(entry);
  if (entry.type === "subchat")
    return [word, chat?.provider && providerName(chat.provider), subagentModel(chat?.summary?.lastModel).model].filter(Boolean).join(" · ");
  const identity = subagentIdentity(entry.agent, provider);
  const model = identity.model && (identity.host ? `${identity.model} on ${identity.host}` : identity.model);
  return [word, identity.name !== word && identity.name, model].filter(Boolean).join(" · ");
}

/** The pill's spoken label: "Agents, 2 need you, 3 working". */
export function agentsSpoken(summary: AgentsSummary): string {
  return `Agents, ${summary.parts.map((part) => part.text).join(", ")}`;
}

/** What a row's swipe (phone, iPad) or hover button (desktop) does: stop what is live, archive a finished subagent. */
export function agentRowAction(entry: AgentEntry): "stop" | "archive" | null {
  if (LIVE.includes(entry.kind)) return "stop";
  return entry.type === "subagent" ? "archive" : null;
}

export function agentsLive(entries: readonly AgentEntry[]): AgentEntry[] {
  return entries.filter((entry) => LIVE.includes(entry.kind));
}

export interface AgentStopCalls {
  /** `agent:interrupt` on a Subchat's own Chat key. */
  interrupt: (chatKey: string) => Promise<unknown>;
  /** `advisor:stop` on the parent Chat. */
  stopAdvisor: (id: string) => Promise<unknown>;
  /** `subagent:stop` on the parent Chat; `session` stops the parent's whole turn. */
  stopSubagent: (id: string, session: boolean) => Promise<{ requiresSessionStop: boolean }>;
  /** Asked once when a provider (Antigravity) can only stop a subagent by stopping the parent's turn. */
  confirmSessionStop: () => Promise<boolean>;
}

/**
 * Stops each live entry: a Subchat's turn, an advisor, or a subagent. A provider that can't stop one subagent alone asks
 * once, then stops the parent's turn, which ends every subagent it runs. Every stop is tried; the first failure is thrown.
 */
export async function stopAgents(entries: readonly AgentEntry[], calls: AgentStopCalls): Promise<void> {
  const live = agentsLive(entries);
  const results = await Promise.allSettled(
    live.map(async (entry) => {
      if (entry.type === "subchat") return { session: false, id: "", done: await calls.interrupt(entry.key) };
      if (entry.agent.source === "milagre-advisor") return { session: false, id: "", done: await calls.stopAdvisor(entry.key) };
      const result = await calls.stopSubagent(entry.key, false);
      return { session: result.requiresSessionStop, id: entry.key, done: undefined };
    }),
  );
  const failure = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
  const blocked = results.flatMap((result) => (result.status === "fulfilled" && result.value.session ? [result.value.id] : []));
  if (blocked.length && (await calls.confirmSessionStop())) await stopTurn(blocked, calls);
  if (failure) throw failure.reason;
}

async function stopTurn(ids: readonly string[], calls: AgentStopCalls): Promise<void> {
  let last: unknown;
  for (const id of ids) {
    try {
      await calls.stopSubagent(id, true);
      return;
    } catch (failure) {
      last = failure;
    }
  }
  throw last;
}

/** What the Agents pill's + menu starts: a Subchat in the parent's Worktree, or an advisor that reads the Chat. */
export type AgentStartKind = "subchat" | "advisor";

/** The host calls behind the + menu (`advisor:create`, `subchat:create`), as the desktop bridge exposes them. */
export type AgentStartBridge = {
  /** Asks an advisor about Chat `chatId`; with no provider it runs on another one. */
  createAdvisor: (chatId: string, request: { prompt: string; provider?: ModelProvider }) => Promise<Subagent>;
  /** Starts a Subchat of `parentId` in its Worktree with the person's first message; it runs on the parent's agent unless `provider` is set. */
  createSubchat: (
    parentId: string,
    request: { body: string; provider?: ModelProvider; sentFrom?: "phone" | "tablet" | "computer" },
  ) => Promise<{ chatKey: string }>;
};

export const AGENT_START: Record<AgentStartKind, { title: string; subtitle: string; placeholder: string; submit: string }> = {
  subchat: { title: "New Subchat", subtitle: "Its own Chat in this Worktree", placeholder: "What should the Subchat do?", submit: "Start Subchat" },
  advisor: { title: "Ask an advisor", subtitle: "Another provider reviews this Chat", placeholder: "What should the advisor look at?", submit: "Ask" },
};

/** The providers the form offers: those with models here; an advisor only on providers that run a read-only analysis. */
export function agentStartProviders(kind: AgentStartKind, models: AgentModels | null | undefined): ModelProvider[] {
  return PROVIDERS.filter((provider) => (models?.[provider]?.length ?? 0) > 0 && (kind === "subchat" || providerCapabilities(provider).advisor));
}

/** A Subchat starts on the parent's provider, an advisor on another one. */
export function agentStartProvider(
  kind: AgentStartKind,
  chatProvider: ModelProvider | undefined,
  offered: readonly ModelProvider[],
): ModelProvider | undefined {
  if (kind === "subchat") return chatProvider && offered.includes(chatProvider) ? chatProvider : offered[0];
  return offered.find((provider) => provider !== chatProvider) ?? offered[0];
}
