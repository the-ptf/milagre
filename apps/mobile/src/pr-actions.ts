import { useEffect, useState } from "react";
import type { MergeMethod, PullRequestDetail } from "@milagre/shared/pull-request-review";
import type { Client } from "./client";
import { writePr } from "./pr-store";

/** Merging, auto-merge and draft state for one PR. Merge asks once more ("Confirm merge") for four seconds before it runs. */
export function usePrActions(client: Client, cwd: string, pr: PullRequestDetail | null) {
  const [method, setMethod] = useState<MergeMethod>("squash");
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<"merge" | "admin" | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!confirming) return;
    const timer = setTimeout(() => setConfirming(null), 4000);
    return () => clearTimeout(timer);
  }, [confirming]);

  async function run(request: Record<string, unknown>, channel = "pr:merge") {
    if (!pr) return;
    setBusy(true);
    const result = await writePr(client, cwd, pr.number, channel, request);
    setBusy(false);
    setError(result.ok ? "" : result.message);
  }
  function merge(admin = false) {
    const step = admin ? "admin" : "merge";
    if (confirming !== step) return setConfirming(step);
    setConfirming(null);
    void run({ method, admin });
  }
  return {
    method,
    setMethod,
    busy,
    confirming,
    error,
    setError,
    merge,
    auto: (on: boolean) => void run(on ? { method, auto: true } : { disableAuto: true }),
    draft: (draft: boolean) => void run({ draft }, "pr:ready"),
  };
}

export type PrActions = ReturnType<typeof usePrActions>;
