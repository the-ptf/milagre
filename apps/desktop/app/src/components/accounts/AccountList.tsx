import type { ReactNode } from "react";
import { Add01Icon, DashboardSpeed02Icon } from "@hugeicons/core-free-icons";
import { accountRows, accountStatus, accountTitle, rowKey, terminalRows } from "@milagre/shared/account-list";
import type { AccountsSnapshot } from "@milagre/shared/model";
import { providerName } from "@milagre/shared/providers";
import { Button } from "../primitives/Button";
import { Icon } from "../primitives/Icon";
import { ProviderLogo } from "../ProviderLogo";
import { DefaultChip, ProviderTile, StatusLine } from "./account-parts";

export type AccountPick = { kind: "account"; key: string } | { kind: "terminal"; provider: string } | { kind: "limits" };

const ROW =
  "flex w-full min-w-0 items-center gap-3 rounded-control px-2.5 text-left transition-colors duration-fast hover:bg-hover aria-[current=true]:bg-hover-2";

function Heading({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex min-h-8 items-center justify-between gap-2 px-2.5 pt-3 pb-1">
      <span className="text-12 font-medium text-ink-3">{children}</span>
      {action}
    </div>
  );
}

export function AccountList({
  snapshot,
  computerLabel,
  pick,
  onPick,
  onAdd,
  autoSwitch,
}: {
  snapshot: AccountsSnapshot | null;
  computerLabel: string;
  pick: AccountPick | null;
  onPick: (pick: AccountPick) => void;
  onAdd: () => void;
  autoSwitch: boolean | null;
}) {
  const rows = accountRows(snapshot);
  const terminal = terminalRows(snapshot);
  const installed = (provider: string) => snapshot?.providers.find((group) => group.provider === provider)?.installed !== false;
  return (
    <div className="relative" data-account-list>
      <span
        aria-hidden
        className="absolute inset-y-0 right-0 w-px bg-[linear-gradient(to_bottom,transparent,var(--line)_64px,var(--line)_calc(100%-64px),transparent)]"
      />
      <nav aria-label="Accounts" className="grid gap-px pr-3">
        <Heading
          action={
            <Button variant="quiet" size={24} onClick={onAdd}>
              <Icon icon={Add01Icon} size={14} />
              Add
            </Button>
          }
        >
          Accounts on {computerLabel}
        </Heading>
        {rows.map(({ provider, account, isDefault }) => {
          const key = rowKey(provider, account.id);
          const status = accountStatus(provider, account, installed(provider));
          return (
            <button
              key={key}
              type="button"
              data-account-row={key}
              aria-current={pick?.kind === "account" && pick.key === key}
              onClick={() => onPick({ kind: "account", key })}
              className={`${ROW} min-h-14 py-2`}
            >
              <ProviderTile provider={provider} />
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate text-13 font-medium text-ink">{accountTitle(provider, account)}</span>
                  {isDefault && <DefaultChip />}
                </span>
                <StatusLine tone={status.tone} label={status.label} />
              </span>
            </button>
          );
        })}
        <button type="button" onClick={onAdd} className={`${ROW} min-h-10 py-2 text-13 text-ink-2`}>
          <span className="flex size-8 shrink-0 items-center justify-center text-ink-3">
            <Icon icon={Add01Icon} size={16} />
          </span>
          Add account
        </button>
        {terminal.length > 0 && <Heading>Signed in from a terminal</Heading>}
        {terminal.map((row) => (
          <button
            key={row.provider}
            type="button"
            data-terminal-row={row.provider}
            aria-current={pick?.kind === "terminal" && pick.provider === row.provider}
            onClick={() => onPick({ kind: "terminal", provider: row.provider })}
            className={`${ROW} min-h-10 py-2`}
          >
            <ProviderLogo provider={row.provider} size={18} />
            <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
              <span className="shrink-0 text-13 font-medium text-ink">{providerName(row.provider)}</span>
              <span className="truncate text-12 text-ink-3">{row.detail}</span>
            </span>
          </button>
        ))}
        <Heading>Rules</Heading>
        <button
          type="button"
          data-limits-row
          aria-current={pick?.kind === "limits"}
          onClick={() => onPick({ kind: "limits" })}
          className={`${ROW} min-h-14 py-2`}
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-control bg-field text-ink-2">
            <Icon icon={DashboardSpeed02Icon} size={16} />
          </span>
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="truncate text-13 font-medium text-ink">Usage limits</span>
            <span className="truncate text-12 text-ink-3">{autoSwitch === null ? "Checking…" : autoSwitch ? "Auto-switch on" : "Auto-switch off"}</span>
          </span>
        </button>
      </nav>
    </div>
  );
}
