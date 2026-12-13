import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AccountsSnapshot, ModelProvider, ProjectAccountScope } from "@milagre/shared/model";
import { applyAccountAssignment, type AccountAssignment, openAccounts } from "@milagre/shared/account-list";
import { ipcErrorMessage } from "@milagre/shared/result";
import type { AccountUsageSource } from "@milagre/shared/use-account-usage";
import { bridgeFor } from "../../lib/computer-bridge";

export type AccountAction = "add" | "select" | "login" | "cancel" | "remove";

export function useAccounts(computerId: string, computerName: string | null, online: boolean) {
  const bridge = bridgeFor(computerId);
  const [snapshot, setSnapshot] = useState<AccountsSnapshot | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const reads = useRef(0);
  const show = useCallback((next: AccountsSnapshot) => {
    setSnapshot(next);
    setError("");
  }, []);
  const fail = useCallback(
    () =>
      setError(
        computerName
          ? `Could not load accounts on ${computerName}. Check that it is online, then refresh.`
          : "Could not load accounts. Check the computer connection, then refresh.",
      ),
    [computerName],
  );
  const load = useCallback((refresh = false) => bridge.listAccounts(refresh).then(show, fail), [bridge, show, fail]);
  useEffect(() => {
    if (!online) return;
    let live = true;
    const open = () => {
      const at = ++reads.current;
      const current = () => live && reads.current === at;
      void openAccounts(
        (refresh) => bridge.listAccounts(refresh),
        (next) => current() && show(next),
        () => current() && fail(),
      );
    };
    open();
    window.addEventListener("focus", open);
    return () => {
      live = false;
      window.removeEventListener("focus", open);
    };
  }, [bridge, show, fail, online]);
  useEffect(() => bridge.onAccountsChanged?.(() => void load()), [bridge, load]);
  const signingIn = snapshot?.providers.some((group) => group.accounts.some((account) => account.state === "signing-in")) ?? false;
  useEffect(() => {
    if (!signingIn) return;
    const timer = window.setInterval(() => void load(), 1500);
    return () => window.clearInterval(timer);
  }, [load, signingIn]);
  const mutate = async (call: () => Promise<AccountsSnapshot>) => {
    reads.current++;
    setBusy(true);
    setError("");
    try {
      const next = await call();
      setSnapshot(next);
      return next;
    } catch (reason) {
      setError(ipcErrorMessage(reason));
      return null;
    } finally {
      setBusy(false);
    }
  };
  const act = (action: AccountAction, provider: ModelProvider, value: string) => mutate(() => bridge.accountAction(action, provider, value));
  const rename = (provider: ModelProvider, id: string, label: string) => mutate(() => bridge.renameAccount(provider, id, label));
  return { bridge, snapshot, setSnapshot, error, busy, signingIn, load, act, rename };
}

export function useAccountScopes(computerId: string) {
  const bridge = bridgeFor(computerId);
  const [scopes, setScopes] = useState<ProjectAccountScope[] | null>(null);
  const [error, setError] = useState("");
  const reads = useRef(0);
  const load = useCallback(async () => {
    const version = ++reads.current;
    try {
      const next = await bridge.listAccountScopes();
      if (version !== reads.current) return;
      setScopes(next);
      setError("");
    } catch (reason) {
      if (version === reads.current) setError(ipcErrorMessage(reason));
    }
  }, [bridge]);
  useEffect(() => {
    void load();
    return bridge.onAccountsChanged?.(() => void load());
  }, [bridge, load]);
  const afterAssignment = (assignment: AccountAssignment) => {
    setScopes((current) => applyAccountAssignment(current, assignment));
    return load();
  };
  return { scopes, error, afterAssignment };
}

export function useUsageSource(computerId: string): AccountUsageSource {
  return useMemo(() => {
    const bridge = bridgeFor(computerId);
    return {
      read: () => bridge.readAccountUsage(),
      cached: () => bridge.getCachedAccountUsage(),
      isActive: () => document.visibilityState === "visible",
      subscribe: (usageChanged: () => void, accountsChanged: () => void) => {
        const usage = bridge.onUsageChanged?.(usageChanged);
        const accounts = bridge.onAccountsChanged?.(accountsChanged);
        return () => {
          usage?.();
          accounts?.();
        };
      },
    };
  }, [computerId]);
}
