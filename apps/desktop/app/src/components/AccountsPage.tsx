import { useRef, useState } from "react";
import { accountRows, rowKey } from "@milagre/shared/account-list";
import { LOCAL_COMPUTER } from "@milagre/shared/chat-scopes";
import type { ModelProvider } from "@milagre/shared/model";
import { useAccountUsage } from "@milagre/shared/use-account-usage";
import { useComputers } from "../lib/computers";
import { AccountDetail } from "./accounts/AccountDetail";
import { AccountList, type AccountPick } from "./accounts/AccountList";
import { AddAccountDialog } from "./accounts/AddAccountDialog";
import { TerminalDetail } from "./accounts/TerminalSignIn";
import { useAccountScopes, useAccounts, useUsageSource } from "./accounts/use-accounts";
import { InlineError } from "./primitives/InlineError";
import { Select } from "./primitives/Select";
import { UsageLimitsDetail, useLimitSettings } from "./settings/LimitAutoSwitchSetting";

function AccountsBrowser({ computerId, computerLabel, remote, online }: { computerId: string; computerLabel: string; remote: string | null; online: boolean }) {
  const accounts = useAccounts(computerId, remote, online);
  const { scopes, error: scopesError, load: loadScopes } = useAccountScopes(computerId);
  const usage = useAccountUsage(useUsageSource(computerId));
  const limits = useLimitSettings(computerId);
  const [chosen, setChosen] = useState<AccountPick | null>(null);
  const detailTop = useRef<HTMLSpanElement>(null);
  const [adding, setAdding] = useState(false);
  const [checking, setChecking] = useState(false);
  const { snapshot } = accounts;
  const rows = accountRows(snapshot);
  const first = rows.find((row) => row.isDefault) ?? rows[0];
  const pick: AccountPick | null =
    chosen?.kind === "account" && !rows.some((row) => rowKey(row.provider, row.account.id) === chosen.key)
      ? null
      : (chosen ?? (first ? { kind: "account", key: rowKey(first.provider, first.account.id) } : null));
  const picked = pick?.kind === "account" ? rows.find((row) => rowKey(row.provider, row.account.id) === pick.key) : undefined;
  const choose = (next: AccountPick) => {
    setChosen(next);
    detailTop.current?.scrollIntoView({ block: "nearest" });
  };
  const check = () => {
    setChecking(true);
    void accounts.load(true).finally(() => setChecking(false));
  };
  return (
    <>
      <InlineError className="mt-4">{accounts.error}</InlineError>
      <div
        data-accounts-settings
        className="mt-5 grid grid-cols-[minmax(220px,300px)_minmax(0,1fr)] overflow-clip rounded-card border border-line bg-surface"
      >
        <AccountList
          snapshot={snapshot}
          computerLabel={computerLabel}
          pick={pick}
          onPick={choose}
          onAdd={() => setAdding(true)}
          autoSwitch={limits.autoSwitch}
        />
        <div className="min-w-0">
          <span ref={detailTop} aria-hidden className="block scroll-mt-4" />
          {!snapshot ? (
            <p role="status" className="p-6 text-13 text-ink-3">
              Checking accounts…
            </p>
          ) : pick?.kind === "limits" ? (
            <UsageLimitsDetail limits={limits} snapshot={snapshot} />
          ) : pick?.kind === "terminal" ? (
            <TerminalDetail provider={pick.provider as ModelProvider} snapshot={snapshot} computerLabel={computerLabel} checking={checking} onCheck={check} />
          ) : picked ? (
            <AccountDetail
              provider={picked.provider}
              account={picked.account}
              snapshot={snapshot}
              bridge={accounts.bridge}
              busy={accounts.busy}
              computerLabel={computerLabel}
              remote={remote}
              usage={usage.snapshot}
              scopes={scopes}
              scopesError={scopesError}
              act={(action, provider, value) => void accounts.act(action, provider, value)}
              reload={check}
              reloadScopes={loadScopes}
              onSnapshot={accounts.setSnapshot}
            />
          ) : null}
        </div>
      </div>
      {adding && snapshot && (
        <AddAccountDialog
          snapshot={snapshot}
          bridge={accounts.bridge}
          computerLabel={computerLabel}
          remote={remote}
          busy={accounts.busy}
          error={accounts.error}
          checking={checking}
          onCheck={check}
          onClose={() => setAdding(false)}
          onAdd={(provider, label) => {
            const before = new Set(snapshot.providers.find((group) => group.provider === provider)?.accounts.map((account) => account.id));
            void accounts.act("add", provider, label).then((next) => {
              const added = next?.providers.find((group) => group.provider === provider)?.accounts.find((account) => !before.has(account.id));
              if (added) setChosen({ kind: "account", key: rowKey(provider, added.id) });
              if (next) setAdding(false);
              return null;
            });
          }}
        />
      )}
    </>
  );
}

export function AccountsPage({ title }: { title: string }) {
  const { thisMac, computers } = useComputers();
  const [chosen, setChosen] = useState<string>(LOCAL_COMPUTER);
  const remote = computers.find((computer) => computer.id === chosen) ?? null;
  const computerId = remote ? remote.id : LOCAL_COMPUTER;
  return (
    <div data-accounts-page>
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-22 font-semibold tracking-[-0.01em] text-ink">{title}</h1>
        {computers.length > 0 && (
          <Select
            label="Computer"
            value={computerId}
            width={200}
            compact
            options={[
              { value: LOCAL_COMPUTER, label: thisMac || "This computer" },
              ...computers.map((computer) => ({ value: computer.id, label: computer.state === "online" ? computer.name : `${computer.name} · Offline` })),
            ]}
            onChange={setChosen}
          />
        )}
      </div>
      <AccountsBrowser
        key={computerId}
        computerId={computerId}
        computerLabel={remote?.name ?? (thisMac || "this computer")}
        remote={remote?.name ?? null}
        online={remote ? remote.state === "online" : true}
      />
    </div>
  );
}
