import type { AgentEntry, AgentKind } from "@milagre/shared/agents-pill";
import { subagentIdentity, subagentState, type SubagentIdentity } from "@milagre/shared/subagent-identity";
import type { AgentSession, ModelProvider, Subagent } from "../../model";
import { useSettings } from "../../lib/settings";
import { ProviderLogo } from "../ProviderLogo";
import { SpinnerRing } from "../primitives/SpinnerRing";

/** A subagent's provider logo, or its letter on its agent type's hue when nothing names a provider. */
export function SubagentMark({ identity, size }: { identity: SubagentIdentity; size: number }) {
  if (identity.provider) return <ProviderLogo provider={identity.provider} size={size} />;
  return <SubagentMonogram identity={identity} size={size} />;
}

function SubagentMonogram({ identity, size }: { identity: SubagentIdentity; size: number }) {
  const { appearance } = useSettings();
  const original = appearance.providerIcons === "original";
  return (
    <span
      aria-hidden
      className="flex shrink-0 items-center justify-center rounded-inline bg-field font-semibold text-ink"
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.62),
        background: original ? `hsl(${identity.hue} 65% 50% / 0.16)` : undefined,
        color: original ? `hsl(${identity.hue} 55% 38%)` : undefined,
      }}
    >
      {identity.monogram}
    </span>
  );
}

type Mark = "running" | "needs" | "failed" | "done" | null;

const MARKS: Record<AgentKind, Mark> = {
  "needs-you": "needs",
  failed: "failed",
  working: "running",
  holding: null,
  queued: null,
  stopped: null,
  done: "done",
};

function CornerMark({ state }: { state: Mark }) {
  if (!state) return null;
  return (
    <span className="absolute -right-1 -bottom-1 flex size-3.5 items-center justify-center rounded-full bg-surface">
      {state === "running" ? (
        <SpinnerRing size={10} stroke={1.5} />
      ) : (
        <span
          className={`flex size-2.5 items-center justify-center rounded-full text-on-accent ${state === "needs" ? "bg-orange" : state === "failed" ? "bg-red" : "bg-green"}`}
        >
          {state === "done" && (
            <svg width={7} height={7} viewBox="0 0 10 10" className="block">
              <path d="M2 5.3l2 2 4-4.6" stroke="currentColor" strokeWidth={2} fill="none" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
        </span>
      )}
    </span>
  );
}

/**
 * The face a subagent wears in the Agents pill and its rows: round, an advisor's outlined, with a corner mark for running,
 * needs you, failed or done. In the collapsed pill, one that needs you wears an orange ring instead.
 */
export function SubagentFace({ agent, provider, size = 28, mark = true }: { agent: Subagent; provider?: ModelProvider; size?: number; mark?: boolean }) {
  const identity = subagentIdentity(agent, provider);
  const state = subagentState(agent);
  const advisor = agent.source === "milagre-advisor";
  const ring = !mark && state === "needs" ? "ring-orange" : "ring-surface";
  return (
    <span data-subagent-face={state} aria-hidden className="relative flex shrink-0" style={{ width: size, height: size }}>
      <span
        className={`flex size-full items-center justify-center rounded-full ring-2 ${ring} ${advisor ? "border border-line-strong bg-surface" : "bg-field"}`}
      >
        <SubagentMark identity={identity} size={Math.round(size * 0.58)} />
      </span>
      {mark && <CornerMark state={state} />}
    </span>
  );
}

/** A Subchat's face: a rounded square with its provider's mark, so it never reads as a subagent. */
export function SubchatFace({ kind, provider, size = 28, mark = true }: { kind: AgentKind; provider?: ModelProvider; size?: number; mark?: boolean }) {
  const ring = !mark && kind === "needs-you" ? "ring-orange" : "ring-surface";
  return (
    <span data-subchat-face={kind} aria-hidden className="relative flex shrink-0" style={{ width: size, height: size }}>
      <span className={`flex size-full items-center justify-center bg-field ring-2 ${ring}`} style={{ borderRadius: Math.round(size * 0.29) }}>
        {provider ? <ProviderLogo provider={provider} size={Math.round(size * 0.58)} /> : null}
      </span>
      {mark && <CornerMark state={MARKS[kind]} />}
    </span>
  );
}

/** Up to three faces for the collapsed Agents pill, overlapping. */
export function AgentFaces({
  entries,
  provider,
  sessions,
}: {
  entries: readonly AgentEntry[];
  provider?: ModelProvider;
  sessions?: Record<string, AgentSession>;
}) {
  if (!entries.length) return null;
  return (
    <span data-agent-faces className="-ml-1 flex">
      {entries.map((entry, index) => (
        <span key={entry.key} className={index ? "-ml-1.5" : ""}>
          {entry.type === "subagent" ? (
            <SubagentFace agent={entry.agent} provider={provider} size={18} mark={false} />
          ) : (
            <SubchatFace kind={entry.kind} provider={sessions?.[entry.key.slice(entry.key.lastIndexOf("#") + 1)]?.provider} size={18} mark={false} />
          )}
        </span>
      ))}
    </span>
  );
}
