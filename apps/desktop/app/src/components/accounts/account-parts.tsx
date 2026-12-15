import type { ReactNode } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Tick02Icon } from "@hugeicons/core-free-icons";
import type { AccountTone } from "@milagre/shared/account-list";
import type { ModelProvider } from "@milagre/shared/model";
import { ProviderLogo } from "../ProviderLogo";

const DOT: Record<AccountTone, string> = {
  ready: "bg-green",
  cli: "bg-accent",
  warning: "bg-orange",
  error: "bg-red",
  muted: "bg-ink-4",
};

export function StatusLine({ tone, label, className = "" }: { tone: AccountTone; label: string; className?: string }) {
  return (
    <span className={`flex min-w-0 items-center gap-1.5 text-12 text-ink-3 ${className}`}>
      <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${DOT[tone]}`} />
      <span className="truncate">{label}</span>
    </span>
  );
}

export function ProviderTile({ provider, size = 32, isDefault = false }: { provider: ModelProvider; size?: 28 | 32 | 40; isDefault?: boolean }) {
  const box = size === 40 ? "size-10 rounded-card" : size === 32 ? "size-8 rounded-control" : "size-7 rounded-control";
  return (
    <span aria-hidden className={`relative flex shrink-0 items-center justify-center border border-line bg-surface ${box}`}>
      <ProviderLogo provider={provider} size={size === 40 ? 22 : 18} />
      {isDefault && (
        <span
          data-default-badge
          className="absolute -right-1 -bottom-1 flex size-3.5 items-center justify-center rounded-full bg-green text-on-green ring-2 ring-surface"
        >
          <HugeiconsIcon icon={Tick02Icon} size={9} strokeWidth={3} color="currentColor" />
        </span>
      )}
    </span>
  );
}

export function DefaultChip() {
  return <span className="shrink-0 rounded-inline bg-green-tint px-1 text-10 font-medium text-green-ink">Default</span>;
}

export function DetailHeader({ icon, title, status }: { icon: ReactNode; title: ReactNode; status: ReactNode }) {
  return (
    <header className="flex items-center gap-3 border-b border-line px-6 py-5">
      {icon}
      <div className="grid min-w-0 gap-0.5">
        <h2 className="truncate text-17 font-semibold text-ink">{title}</h2>
        {status}
      </div>
    </header>
  );
}

export function DetailRow({
  label,
  description,
  children,
  stacked = false,
}: {
  label: string;
  description?: ReactNode;
  children?: ReactNode;
  stacked?: boolean;
}) {
  return (
    <div
      data-settings-row
      className={`flex gap-x-6 gap-y-3 border-b border-line px-6 py-4 last:border-b-0 ${stacked ? "flex-col" : "items-start justify-between"}`}
    >
      <div className="grid min-w-0 gap-0.5">
        <span className="text-13 font-medium text-ink">{label}</span>
        {description && <span className="text-12 text-ink-3">{description}</span>}
      </div>
      {children !== undefined && <div className={`text-13 text-ink-2 ${stacked ? "min-w-0" : "max-w-[60%] shrink-0"}`}>{children}</div>}
    </div>
  );
}

export function TerminalCommand({ command, lead = "Switch it from a terminal" }: { command: string; lead?: string }) {
  return (
    <span className="flex flex-wrap items-center gap-2 text-12 text-ink-3">
      {lead}
      <code className="rounded-inline bg-inset px-1.5 py-0.5 font-mono text-12 text-ink">{command}</code>
    </span>
  );
}
