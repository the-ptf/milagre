import type { AccountsSnapshot, ModelProvider, ProjectAccountScope, ProjectAccountsSnapshot, ProviderAccount } from "./model";
import { providerCapabilities } from "./provider-capabilities.mjs";
import { providerName } from "./providers.mjs";

export type AccountTone = "ready" | "cli" | "warning" | "error" | "muted";
export type AccountGroup = AccountsSnapshot["providers"][number];
export type AccountRow = { provider: ModelProvider; account: ProviderAccount; isDefault: boolean };
export type TerminalRow = { provider: ModelProvider; detail: string; tone: AccountTone; installed: boolean };

export const TERMINAL_SIGN_IN: Partial<Record<ModelProvider, string>> = {
  claude: "claude auth login",
  codex: "codex login",
  kiro: "kiro-cli login",
  grok: "grok login",
  opencode: "opencode auth login",
  pi: "pi auth login",
};

export const isCliLogin = (provider: ModelProvider, id: string) => id === "default" && (provider === "claude" || provider === "codex");

export function accountName(provider: ModelProvider, account: Pick<ProviderAccount, "id" | "label" | "renamed">) {
  if (account.renamed) return account.label;
  if (isCliLogin(provider, account.id)) return "Terminal";
  return account.id === "default" && provider === "antigravity" ? "Main" : account.label;
}

export function accountTitle(provider: ModelProvider, account: Pick<ProviderAccount, "id" | "label" | "renamed">) {
  return `${providerName(provider)} · ${accountName(provider, account)}`;
}

export function planLabel(plan: string | undefined) {
  const value = plan?.trim().replace(/_/g, " ");
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : "";
}

export function accountStatus(provider: ModelProvider, account: ProviderAccount, installed = true): { label: string; tone: AccountTone } {
  if (!installed) return { label: "Not installed", tone: "muted" };
  if (account.missing) return { label: "Removed", tone: "error" };
  const plan = planLabel(account.plan);
  const withPlan = (label: string) => (plan ? `${label} · ${plan}` : label);
  if (account.state === "signing-in") return { label: "Signing in…", tone: "warning" };
  if (account.state === "ready")
    return isCliLogin(provider, account.id) ? { label: withPlan("CLI login"), tone: "cli" } : { label: withPlan("Signed in"), tone: "ready" };
  if (account.state === "signed-out") return { label: "Not signed in", tone: "warning" };
  if (account.state === "error") return { label: "Needs attention", tone: "error" };
  return { label: "Checking…", tone: "muted" };
}

export function managedProvider(group: Pick<AccountGroup, "provider" | "installed">) {
  if (!providerCapabilities(group.provider).addAccounts) return false;
  return group.installed !== false || providerCapabilities(group.provider).managedInstall;
}

export function accountRows(snapshot: AccountsSnapshot | null): AccountRow[] {
  return (snapshot?.providers ?? [])
    .filter((group) => managedProvider(group) && group.installed !== false)
    .flatMap((group) =>
      group.accounts
        .filter((account) => account.id !== "default" || account.state !== "signed-out")
        .map((account) => ({ provider: group.provider, account, isDefault: group.selectedId === account.id })),
    );
}

export function terminalRows(snapshot: AccountsSnapshot | null): TerminalRow[] {
  return (snapshot?.providers ?? [])
    .filter((group) => !managedProvider(group))
    .map((group) => {
      const account = group.accounts.find((entry) => entry.id === "default") ?? group.accounts[0];
      const row = (detail: string, tone: AccountTone, installed = true) => ({ provider: group.provider, detail, tone, installed });
      if (group.installed === false || !account) return row("Not installed", "muted", false);
      if (account.state === "ready") return row(account.email || planLabel(account.plan) || "Signed in", "ready");
      if (account.state === "unknown") return row("Checking…", "muted");
      return row("Not signed in", "warning");
    });
}

export function listedTerminalRows(snapshot: AccountsSnapshot | null): TerminalRow[] {
  return terminalRows(snapshot).filter((row) => row.installed && row.tone === "ready");
}

export function rowKey(provider: ModelProvider, id: string) {
  return `${provider}:${id}`;
}

export type ProjectChoice = {
  scope: ProjectAccountScope;
  on: boolean;
  elsewhere: string | null;
  cli: boolean;
};

export type AccountAssignment = { key: string; provider: ModelProvider; result: ProjectAccountsSnapshot };

export function applyAccountAssignment(scopes: ProjectAccountScope[] | null, { key, provider, result }: AccountAssignment) {
  const group = result.providers.find((item) => item.provider === provider);
  return (
    scopes?.map((scope) =>
      scope.key === key
        ? {
            ...scope,
            accounts: group ? { ...scope.accounts, [provider]: group.effectiveId } : scope.accounts,
            cleanupWarnings: result.cleanupWarnings ?? { ...scope.cleanupWarnings, [provider]: result.cleanupWarning },
          }
        : scope,
    ) ?? null
  );
}

export function projectChoices(
  scopes: ProjectAccountScope[],
  provider: ModelProvider,
  accountId: string,
  snapshot: AccountsSnapshot | null,
  query = "",
): { choices: ProjectChoice[]; on: number; total: number } {
  const group = snapshot?.providers.find((entry) => entry.provider === provider);
  const defaultId = group?.selectedId ?? "default";
  const label = (id: string) => {
    if (isCliLogin(provider, id)) return "CLI login";
    const account = group?.accounts.find((entry) => entry.id === id);
    return account ? accountTitle(provider, account) : "Removed account";
  };
  const all = scopes.map((scope) => {
    const effective = scope.accounts?.[provider] ?? defaultId;
    const on = effective === accountId;
    return {
      scope,
      on,
      elsewhere: on || effective === defaultId ? null : label(effective),
      cli: !on && isCliLogin(provider, effective),
    };
  });
  const needle = query.trim().toLowerCase();
  const shown = needle ? all.filter((choice) => choice.scope.name.toLowerCase().includes(needle)) : all;
  return {
    choices: [...shown.filter((choice) => choice.on), ...shown.filter((choice) => !choice.on)],
    on: all.filter((choice) => choice.on).length,
    total: all.length,
  };
}

export function toggleTarget(choice: ProjectChoice, accountId: string, defaultId: string): string | null | undefined {
  if (!choice.on) return accountId === defaultId ? null : accountId;
  return accountId === defaultId ? undefined : null;
}

export function switchOrder(snapshot: AccountsSnapshot | null): { provider: ModelProvider; names: string[] }[] {
  const ready = accountRows(snapshot).filter((row) => row.account.state === "ready");
  return [...new Set(ready.map((row) => row.provider))]
    .map((provider) => ({
      provider,
      names: ready.filter((row) => row.provider === provider).map((row) => accountName(row.provider, row.account)),
    }))
    .filter((entry) => entry.names.length > 1);
}

export type AccountsRefresh = boolean | "terminal";

/** Opening or returning to Accounts shows the saved list at once, then the default accounts rechecked on the computer that owns
 * them: a terminal sign-in switches them without Milagre hearing of it. A computer too old to recheck keeps the saved list. */
export async function openAccounts(
  read: (refresh: AccountsRefresh) => Promise<AccountsSnapshot>,
  show: (snapshot: AccountsSnapshot) => void,
  fail: () => void,
): Promise<void> {
  await read(false).then(show, fail);
  await read("terminal").then(show, () => {});
}
