import { useCallback, useEffect, useState } from "react";
import type { AccountsSnapshot, CliStatus, ModelProvider } from "@milagre/shared/model";
import type { CliProgress, MilagreBridge } from "../electron";
import { Button } from "./primitives/Button";
import { FIELD } from "./primitives/Field";
import { InlineError } from "./primitives/InlineError";
import { ProgressBar } from "./primitives/ProgressBar";

const MB = 1024 * 1024;

export function AntigravityInstall({ bridge, remote, onInstalled }: { bridge: MilagreBridge; remote: string | null; onInstalled: () => void }) {
  const [status, setStatus] = useState<CliStatus | null>(null);
  const [progress, setProgress] = useState<CliProgress | null>(null);
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const refresh = useCallback(() => {
    bridge
      .getCliStatus()
      .then((all) => setStatus(all.antigravity ?? null))
      .catch(() => setStatus(null));
  }, [bridge]);
  useEffect(() => {
    refresh();
    if (remote) return;
    return window.milagre.onCliProgress?.((next) => {
      if (next.provider === "antigravity") setProgress(next);
    });
  }, [refresh, remote]);
  const install = async () => {
    setWorking(true);
    setError("");
    setProgress(null);
    try {
      const result = await window.milagre.updateCli("antigravity");
      if (!result.ok) setError(result.error ?? "Antigravity could not be installed. Try again.");
      else onInstalled();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Antigravity could not be installed. Try again.");
    } finally {
      setWorking(false);
      setProgress(null);
      refresh();
    }
  };
  const missing = status?.state === "missing" || status?.state === "broken";
  const outdated = status?.state === "outdated";
  const label = working ? "Installing…" : status?.state === "broken" ? "Reinstall" : outdated ? "Update" : "Install";
  const detail = !working
    ? missing
      ? remote
        ? `Not installed on ${remote}. Install it from Milagre on that computer.`
        : "Not installed. Milagre downloads Antigravity for you."
      : outdated
        ? "A newer Antigravity is available."
        : status
          ? "Installed."
          : "Checking…"
    : progress?.phase === "download"
      ? `Downloading ${Math.round(progress.received / MB)} of ${Math.max(1, Math.round(progress.total / MB))} MB`
      : progress?.phase === "extract"
        ? "Unpacking…"
        : progress?.phase === "validate"
          ? "Checking…"
          : "Starting…";
  const percent = progress?.phase === "download" && progress.total ? Math.min(100, Math.round((progress.received / progress.total) * 100)) : null;
  return (
    <div data-antigravity-row className="grid gap-2 rounded-control border border-line p-3">
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0 space-y-1">
          <span className="block text-13 font-medium">Antigravity</span>
          <span role="status" className="block text-12 text-ink-3">
            {detail}
          </span>
        </span>
        {!remote && (missing || outdated || working) && (
          <Button variant="secondary" size={28} disabled={working} onClick={() => void install()}>
            {label}
          </Button>
        )}
      </div>
      {working && <ProgressBar label="Antigravity download" value={(percent ?? 5) / 100} />}
      <InlineError size={12}>{error}</InlineError>
    </div>
  );
}

export function SignInCode({
  bridge = window.milagre,
  provider,
  accountId,
  url,
  onDone,
  className = "px-3 pb-3 pl-[42px]",
}: {
  bridge?: MilagreBridge;
  className?: string;
  provider: ModelProvider;
  accountId: string;
  url: string;
  onDone: (next: AccountsSnapshot) => void;
}) {
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  return (
    <form
      data-sign-in-code
      className={`grid gap-2 ${className}`}
      onSubmit={(event) => {
        event.preventDefault();
        setSending(true);
        setError("");
        bridge
          .submitAccountCode(provider, accountId, code)
          .then(onDone)
          .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Could not send the code. Try again."))
          .finally(() => setSending(false));
      }}
    >
      <a href={url} target="_blank" rel="noreferrer" className="w-fit text-12 text-ink underline">
        Open the sign-in link
      </a>
      <div className="flex max-w-[390px] gap-2">
        <input
          aria-label="Sign-in code"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          placeholder="Paste the code"
          autoComplete="off"
          spellCheck={false}
          className={`${FIELD} min-w-0 flex-1`}
        />
        <Button type="submit" size={28} disabled={sending || !code.trim()}>
          {sending ? "Signing in…" : "Sign in"}
        </Button>
      </div>
      <InlineError size={12}>{error}</InlineError>
    </form>
  );
}
