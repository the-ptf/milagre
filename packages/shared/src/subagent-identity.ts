import { providerName } from "./providers.mjs";
import { MODEL_CATALOG } from "./model-catalog.mjs";
import { subagentActive } from "./agent-runs.mjs";
import type { ChatStep, ModelProvider, Subagent } from "./model.ts";

/** What a subagent's face and row say about it: one of these, loudest first. */
export type SubagentState = "needs" | "running" | "failed" | "done";

/** Who a subagent is, for its face, its rows and the tool-call row that started it. */
export type SubagentIdentity = {
  /** The provider whose logo it wears; absent for a subagent nothing names a provider for. */
  provider?: ModelProvider;
  /** "Claude", "Codex", or the agent type when no provider is known ("Hermes"). */
  name: string;
  /** "Explore", "Advisor", "Execution"; absent when nothing says. */
  role?: string;
  /** The model's name without its host: "Opus 5.5", "qwen3-coder:32b". */
  model?: string;
  /** Where a local or routed model runs: "Ollama", "LM Studio", "OpenRouter". */
  host?: string;
  /** The letter a face without a provider logo shows. */
  monogram: string;
  /** 0-359, the same for every subagent of one agent type, for a face without a provider logo. */
  hue: number;
};

const HOSTS: Record<string, string> = { ollama: "Ollama", lmstudio: "LM Studio", "lm-studio": "LM Studio", openrouter: "OpenRouter" };

export function subagentState(agent: Pick<Subagent, "status" | "approvals">): SubagentState {
  if (agent.approvals?.length) return "needs";
  if (subagentActive(agent)) return "running";
  return agent.status === "failed" ? "failed" : "done";
}

function words(value: string): string {
  const text = value.replace(/[-_]+/g, " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function hueOf(value: string): number {
  let hue = 0;
  for (const char of value) hue = (hue * 31 + char.charCodeAt(0)) % 360;
  return hue;
}

/** "pi:ollama/qwen3" → qwen3 on Ollama; a catalog id → its name ("claude-opus-5-5" → "Opus 5.5"). */
export function subagentModel(id: string | undefined): { model?: string; host?: string } {
  if (!id) return {};
  const bare = id.replace(/^[a-z]+:(?=[^/]+\/)/, "");
  const [first, ...rest] = bare.split("/");
  const host = rest.length ? HOSTS[first!.toLowerCase()] : undefined;
  const model = host ? rest.join("/") : bare;
  return { model: MODEL_CATALOG.find((option) => option.id === model)?.name ?? model, ...(host ? { host } : {}) };
}

/** `provider` is the Chat's own: a native subagent runs on it when the subagent names none. */
export function subagentIdentity(agent: Pick<Subagent, "provider" | "model" | "agentType" | "source" | "mode">, provider?: ModelProvider): SubagentIdentity {
  const own = agent.provider ?? provider;
  const type = agent.agentType && agent.agentType !== "general-purpose" ? agent.agentType : undefined;
  const role = agent.source === "milagre-advisor" ? (agent.mode === "execution" ? "Execution" : "Advisor") : type ? words(type) : undefined;
  const name = own ? providerName(own) : type ? words(type) : "Agent";
  const seed = type ?? agent.model ?? name;
  return {
    ...(own ? { provider: own } : {}),
    name,
    ...(role ? { role } : {}),
    ...subagentModel(agent.model),
    monogram: name.charAt(0).toUpperCase(),
    hue: hueOf(seed),
  };
}

/** "Claude · Explore · Opus 5.5", "OpenCode · Reviewer · qwen3-coder on Ollama". */
export function subagentByline(identity: SubagentIdentity): string {
  const model = identity.model && (identity.host ? `${identity.model} on ${identity.host}` : identity.model);
  return [identity.name, identity.role, model].filter(Boolean).join(" · ");
}

export type SubagentTally = Record<SubagentState, number>;

export function subagentTally(agents: readonly Pick<Subagent, "status" | "approvals">[]): SubagentTally {
  const tally: SubagentTally = { needs: 0, running: 0, failed: 0, done: 0 };
  for (const agent of agents) tally[subagentState(agent)]++;
  return tally;
}

/** The pill's words: "1 needs you · 2 running", or "3 done" once nothing is left to wait for. */
export function subagentPillLabel(tally: SubagentTally): string {
  const parts = [tally.needs ? `${tally.needs} needs you` : "", tally.running ? `${tally.running} running` : ""].filter(Boolean);
  if (parts.length) return parts.join(" · ");
  return [tally.failed ? `${tally.failed} failed` : "", tally.done ? `${tally.done} done` : ""].filter(Boolean).join(" · ") || "Subagents";
}

/** A tool call that starts a subagent: Claude's and OpenCode's Agent tool, Antigravity's start_subagent, Milagre's create_advisor. */
export function startsSubagent(step: Pick<ChatStep, "title" | "source">): boolean {
  if (step.source?.server === "milagre") return step.source.name === "create_advisor";
  return /^(?:Ran|Started) an agent\b|^Started (?:a|\d+) subagents?\b/.test(step.title);
}

const ADVISOR_ID = /"id"\s*:\s*"(advisor:[^"]+)"/;

/**
 * The subagent a tool call started: Claude's Agent call shares its id, create_advisor names its advisor in its result (or,
 * before that arrives, its title in the call). Codex starts its subagents without a tool call, and Antigravity's call
 * doesn't say which ones it started.
 */
export function stepSubagent(step: Pick<ChatStep, "id" | "source" | "detail" | "input">, agents: readonly Subagent[]): Subagent | undefined {
  if (!agents.length) return undefined;
  const same = agents.find((agent) => agent.id === step.id);
  if (same || step.source?.server !== "milagre" || step.source.name !== "create_advisor") return same;
  const id = step.detail?.match(ADVISOR_ID)?.[1];
  if (id) return agents.find((agent) => agent.id === id);
  let title: unknown;
  try {
    title = JSON.parse(step.input ?? "").title;
  } catch {}
  return typeof title === "string" ? agents.findLast((agent) => agent.source === "milagre-advisor" && agent.title === title) : undefined;
}
