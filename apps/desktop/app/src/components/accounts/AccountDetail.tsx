import { useState } from "react";
import { Delete02Icon, RefreshIcon } from "@hugeicons/core-free-icons";
import { type AccountAssignment, TERMINAL_SIGN_IN, accountName, accountStatus, accountTitle, isCliLogin, planLabel } from "@milagre/shared/account-list";
import type { AccountsSnapshot, ModelProvider, ProjectAccountScope, ProviderAccount, UsageSnapshot } from "@milagre/shared/model";
import { providerName } from "@milagre/shared/providers";
import type { MilagreBridge } from "../../electron";
import { AntigravityInstall, SignInCode } from "../AccountsSettings";
import { Button } from "../primitives/Button";
import { Icon } from "../primitives/Icon";
import { DefaultChip, DetailHeader, DetailRow, ProviderTile, StatusLine, TerminalCommand } from "./account-parts";
import { AccountProjects } from "./AccountProjects";
import { AccountUsage } from "./AccountUsage";
import { RenameField } from "../sidebar/RenameField";
import type { AccountAction } from "./use-accounts";

function SignInAction({
  provider,
  account,
  busy,
  computerLabel,
  act,
}: {
  provider: ModelProvider;
  account: ProviderAccount;
  busy: boolean;
  computerLabel: string;
  act: (action: AccountAction) => void;
}) {
  if (isCliLogin(provider, account.id)) return <TerminalCommand command={TERMINAL_SIGN_IN[provider]!} />;
  if (account.state === "signing-in")
    return (
      <div className="flex flex-wrap items-center justify-end gap-2 text-12 text-ink-3">
        Finish signing in in {computerLabel}'s browser
        <Button variant="secondary" size={28} disabled={busy} onClick={() => act("cancel")}>
          Cancel
        </Button>
      </div>
    );
  return (
    <div className="flex justify-end">
      <Button variant={account.state === "ready" ? "ghost" : "primary"} size={28} disabled={busy} onClick={() => act("login")}>
        <Icon icon={RefreshIcon} size={14} />
        {account.state === "ready" ? "Re-authenticate" : "Sign in"}
      </Button>
    </div>
  );
}

function AccountName({
  provider,
  account,
  busy,
  rename,
}: {
  provider: ModelProvider;
  account: ProviderAccount;
  busy: boolean;
  rename: (label: string) => void;
}) {
  const [mode, setMode] = useState<"idle" | "editing" | "cancelled">("idle");
  const name = accountName(provider, account);
  const builtIn = account.id === "default" ? accountName(provider, { ...account, renamed: undefined }) : undefined;
  return (
    <span className="flex min-w-0 items-baseline gap-0.5">
      <span className="shrink-0">{providerName(provider)} ·</span>
      {mode === "editing" ? (
        <RenameField
          initial={name}
          label="Account name"
          maxLength={80}
          placeholder={builtIn}
          fit
          className="min-w-[4ch] rounded-inline px-1 ring-1 ring-line-strong ring-inset"
          onDone={(next) => {
            setMode(next === null ? "cancelled" : "idle");
            if (next === null || next === name || (!next && !account.renamed)) return;
            rename(next);
          }}
        />
      ) : (
        <button
          type="button"
          data-account-name
          autoFocus={mode === "cancelled"}
          title="Rename"
          disabled={busy}
          onClick={() => setMode("editing")}
          className="min-w-0 cursor-text truncate rounded-inline px-1 text-left transition-colors duration-fast hover:bg-hover"
        >
          {name}
        </button>
      )}
    </span>
  );
}

export function AccountDetail({
  provider,
  account,
  snapshot,
  bridge,
  busy,
  computerLabel,
  remote,
  usage,
  scopes,
  scopesError,
  act,
  rename,
  reload,
  afterAssignment,
  onSnapshot,
}: {
  provider: ModelProvider;
  account: ProviderAccount;
  snapshot: AccountsSnapshot;
  bridge: MilagreBridge;
  busy: boolean;
  computerLabel: string;
  remote: string | null;
  usage: UsageSnapshot | null;
  scopes: ProjectAccountScope[] | null;
  scopesError: string;
  act: (action: AccountAction, provider: ModelProvider, value: string) => void;
  rename: (provider: ModelProvider, id: string, label: string) => void;
  reload: () => void;
  afterAssignment: (assignment: AccountAssignment) => Promise<void>;
  onSnapshot: (next: AccountsSnapshot) => void;
}) {
  const group = snapshot.providers.find((entry) => entry.provider === provider)!;
  const installed = group.installed !== false;
  const isDefault = group.selectedId === account.id;
  const defaultAccount = group.accounts.find((entry) => entry.id === group.selectedId);
  const status = accountStatus(provider, account, installed);
  const name = providerName(provider);
  const cli = isCliLogin(provider, account.id);
  const plan = planLabel(account.plan);
  const where = account.email ? (cli ? `${account.email}, the login your terminal's ${provider} uses` : account.email) : account.message || status.label;
  return (
    <section aria-label={accountTitle(provider, account)} data-account-detail={`${provider}:${account.id}`} className="min-w-0">
      <DetailHeader
        icon={<ProviderTile provider={provider} size={40} />}
        title={<AccountName provider={provider} account={account} busy={busy} rename={(label) => rename(provider, account.id, label)} />}
        status={<StatusLine tone={status.tone} label={status.label} />}
      />
      {!installed && provider === "antigravity" ? (
        <DetailRow label="Install" description={`Milagre downloads Antigravity on ${computerLabel}.`} stacked>
          <AntigravityInstall bridge={bridge} remote={remote} onInstalled={reload} />
        </DetailRow>
      ) : (
        <>
          <DetailRow label="Account" description={where} stacked={cli || account.state === "signing-in"}>
            <SignInAction provider={provider} account={account} busy={busy} computerLabel={computerLabel} act={(action) => act(action, provider, account.id)} />
            {account.state === "signing-in" && account.signInUrl && (
              <SignInCode bridge={bridge} provider={provider} accountId={account.id} url={account.signInUrl} onDone={onSnapshot} className="mt-3" />
            )}
            {account.message && account.email && (
              <p role={account.state === "error" ? "alert" : "status"} className="mt-2 text-12 text-ink-3">
                {account.message}
              </p>
            )}
          </DetailRow>
          <DetailRow
            label="Default"
            description={
              isDefault
                ? `New Projects on ${computerLabel} use it for ${name}.`
                : `New Projects on ${computerLabel} use ${defaultAccount ? accountTitle(provider, defaultAccount) : "another account"}.`
            }
          >
            <div className="flex justify-end">
              {isDefault ? (
                <DefaultChip />
              ) : (
                <Button variant="secondary" size={28} disabled={busy || account.state !== "ready"} onClick={() => act("select", provider, account.id)}>
                  Make default
                </Button>
              )}
            </div>
          </DetailRow>
          {account.state === "ready" && <AccountUsage provider={provider} accountId={account.id} plan={plan} usage={usage} />}
          <AccountProjects
            provider={provider}
            accountId={account.id}
            snapshot={snapshot}
            scopes={scopes}
            scopesError={scopesError}
            onChanged={afterAssignment}
          />
          {account.id !== "default" && (
            <DetailRow label="Remove" description="Takes it out of Milagre; its local profile stays. Projects on it will need another account.">
              <div className="flex justify-end">
                <Button variant="danger-ghost" size={28} disabled={busy} onClick={() => act("remove", provider, account.id)}>
                  <Icon icon={Delete02Icon} size={14} />
                  Remove
                </Button>
              </div>
            </DetailRow>
          )}
        </>
      )}
    </section>
  );
}
