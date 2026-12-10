import type { ModelProvider, UsageSnapshot } from "@milagre/shared/model";
import { formatPercent, formatResetsAt, shownPercent, shownSuffix, usageTone } from "@milagre/shared/usage";
import { useDisplayNow } from "../../lib/display-clock";
import { useSettings } from "../../lib/settings";
import { UsageBar } from "../usage/UsageBar";
import { DetailRow } from "./account-parts";

export function AccountUsage({ provider, accountId, plan, usage }: { provider: ModelProvider; accountId: string; plan: string; usage: UsageSnapshot | null }) {
  const { usageDisplay } = useSettings();
  const now = useDisplayNow(30_000);
  const entry = usage?.providers.find((item) => item.provider === provider && item.account?.id === accountId);
  const stale = entry?.status === "error" && entry.windows.length > 0;
  return (
    <DetailRow label="Plan usage" description={plan ? `${plan} plan` : undefined} stacked>
      {!entry ? (
        <p className="text-12 text-ink-3">{usage ? "No usage reported for this account yet." : "Checking usage…"}</p>
      ) : entry.windows.length ? (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] gap-x-6 gap-y-3" data-account-usage-windows>
          {entry.windows.map((window) => (
            <div key={window.id} className="grid min-w-0 gap-1.5">
              <p className="flex items-baseline justify-between gap-2 text-12 text-ink-3">
                <span className="truncate">{[window.label, formatResetsAt(window.resetsAt, now)].filter(Boolean).join(" · ")}</span>
                <span className="shrink-0 text-12 font-semibold text-ink tabular-nums">
                  {formatPercent(shownPercent(window.usedPercent, usageDisplay))} {shownSuffix(usageDisplay)}
                </span>
              </p>
              <UsageBar usedPercent={window.usedPercent} display={usageDisplay} tone={stale ? "stale" : usageTone(window.usedPercent)} className="h-1 w-full" />
            </div>
          ))}
        </div>
      ) : (
        <p className="text-12 text-ink-3">{entry.message || "Usage unavailable."}</p>
      )}
      {entry?.bankedResets ? <p className="mt-2 text-12 text-ink-2">Banked resets: {entry.bankedResets} left</p> : null}
    </DetailRow>
  );
}
