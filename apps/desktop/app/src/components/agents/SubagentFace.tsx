import { subagentIdentity, subagentState, type SubagentIdentity } from "@milagre/shared/subagent-identity";
import type { ModelProvider, Subagent } from "../../model";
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

/** The tile a subagent wears in the pill and its rows, with a corner mark for running, needs you, failed or done. */
export function SubagentFace({ agent, provider, size = 28, mark = true }: { agent: Subagent; provider?: ModelProvider; size?: number; mark?: boolean }) {
  const identity = subagentIdentity(agent, provider);
  const state = subagentState(agent);
  return (
    <span data-subagent-face={state} aria-hidden className="relative flex shrink-0" style={{ width: size, height: size }}>
      <span className="flex size-full items-center justify-center bg-field ring-2 ring-surface" style={{ borderRadius: Math.round(size * 0.29) }}>
        <SubagentMark identity={identity} size={Math.round(size * 0.58)} />
      </span>
      {mark && (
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
      )}
    </span>
  );
}

/** Up to three faces of the subagents still at work, overlapping, for the pill. */
export function SubagentFaces({ agents, provider }: { agents: Subagent[]; provider?: ModelProvider }) {
  const shown = agents.filter((agent) => subagentState(agent) !== "done").slice(0, 3);
  if (!shown.length) return null;
  return (
    <span data-subagent-faces className="-ml-1 flex">
      {shown.map((agent, index) => (
        <span key={agent.id} className={index ? "-ml-1.5" : ""}>
          <SubagentFace agent={agent} provider={provider} size={18} mark={false} />
        </span>
      ))}
    </span>
  );
}
