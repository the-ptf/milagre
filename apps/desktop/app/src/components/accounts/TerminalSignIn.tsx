import { useState } from "react";
import { TERMINAL_SIGN_IN, terminalRows } from "@milagre/shared/account-list";
import type { AccountsSnapshot, ModelProvider } from "@milagre/shared/model";
import { INSTALL_OFFERS, providerName } from "@milagre/shared/providers";
import { InstallOffer } from "../InstallOffer";
import { Button } from "../primitives/Button";
import { DetailHeader, DetailRow, StatusLine, ProviderTile } from "./account-parts";

export function CommandBox({ command, onCheck, checking }: { command: string; onCheck: () => void; checking: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-control bg-inset py-1 pr-1 pl-2.5">
      <code className="min-w-0 flex-1 font-mono text-12 break-all text-ink">{command}</code>
      <Button
        variant="secondary"
        size={24}
        onClick={() =>
          void navigator.clipboard.writeText(command).then(
            () => setCopied(true),
            () => {},
          )
        }
      >
        {copied ? "Copied" : "Copy"}
      </Button>
      <Button variant="secondary" size={24} disabled={checking} onClick={onCheck}>
        {checking ? "Checking…" : "Check again"}
      </Button>
    </div>
  );
}

export function TerminalHowTo({
  provider,
  snapshot,
  computerLabel,
  checking,
  onCheck,
}: {
  provider: ModelProvider;
  snapshot: AccountsSnapshot;
  computerLabel: string;
  checking: boolean;
  onCheck: () => void;
}) {
  const row = terminalRows(snapshot).find((entry) => entry.provider === provider);
  const command = TERMINAL_SIGN_IN[provider];
  if (row && !row.installed)
    return INSTALL_OFFERS[provider] ? (
      <InstallOffer provider={provider} />
    ) : (
      <p className="text-12 text-ink-3">
        Install {providerName(provider)} on {computerLabel}, then check again.
      </p>
    );
  return command ? <CommandBox command={command} checking={checking} onCheck={onCheck} /> : null;
}

export function TerminalDetail({
  provider,
  snapshot,
  computerLabel,
  checking,
  onCheck,
}: {
  provider: ModelProvider;
  snapshot: AccountsSnapshot;
  computerLabel: string;
  checking: boolean;
  onCheck: () => void;
}) {
  const row = terminalRows(snapshot).find((entry) => entry.provider === provider);
  const account = snapshot.providers.find((group) => group.provider === provider)?.accounts[0];
  return (
    <section aria-label={providerName(provider)} data-terminal-detail={provider} className="min-w-0">
      <DetailHeader
        icon={<ProviderTile provider={provider} size={40} />}
        title={providerName(provider)}
        status={<StatusLine tone={row?.tone ?? "muted"} label={row?.detail ?? "Checking…"} />}
      />
      <DetailRow
        label="Signed in from a terminal"
        description={`${providerName(provider)} uses the account its own CLI is signed in to on ${computerLabel}. Milagre can't add more.`}
        stacked
      >
        <TerminalHowTo provider={provider} snapshot={snapshot} computerLabel={computerLabel} checking={checking} onCheck={onCheck} />
        {account?.message && account.state !== "ready" && <p className="mt-2 text-12 text-ink-3">{account.message.replaceAll("`", "")}</p>}
      </DetailRow>
    </section>
  );
}
