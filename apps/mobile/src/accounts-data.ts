import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import type { AccountsSnapshot, ModelProvider, ProjectAccountScope, UsageSnapshot } from "@milagre/shared/model";
import { applyAccountAssignment, type AccountAssignment, openAccounts, type AccountTone } from "@milagre/shared/account-list";
import { useAccountUsage } from "@milagre/shared/use-account-usage";
import { allComputers, useComputerViews } from "./all-computers";
import { useSession } from "./session";
import type { Client } from "./client";
import type { Tone } from "./icons";

export type AccountAction = "select" | "login" | "cancel" | "remove";

export const TONE_INK: Record<AccountTone, Tone> = {
  ready: "greenInk",
  cli: "accentInk",
  warning: "orangeInk",
  error: "redInk",
  muted: "ink3",
};

export function useAccountsComputer(hostId?: string) {
  const session = useSession();
  const views = useComputerViews();
  const current = !hostId || hostId === session.client?.url;
  const view = current ? null : (views.find((entry) => entry.hostId === hostId) ?? null);
  const client = current ? session.client : view ? allComputers.clientFor(view.hostId) : null;
  return { client, current, name: (current ? session.hostName : view?.name) || "your computer" };
}

const LOAD_FAILED = "Could not load accounts. Check the computer connection, then refresh.";

/** `terminal` is for the Accounts screens: each visit, and each return to the app, rechecks the terminal sign-ins on the computer. */
export function useAccounts(client: Client | null, current: boolean, { terminal = false } = {}) {
  const { refreshProviders } = useSession();
  const [snapshot, setSnapshot] = useState<AccountsSnapshot | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const reads = useRef(0);
  const show = useCallback((value: AccountsSnapshot) => {
    setSnapshot(value);
    setError("");
  }, []);
  const fail = useCallback(() => setError(LOAD_FAILED), []);
  const load = useCallback(
    (refresh = false) => (client ? client.call<AccountsSnapshot>("accounts:list", [refresh]).then(show, fail) : Promise.resolve()),
    [client, show, fail],
  );
  useFocusEffect(
    useCallback(() => {
      if (!terminal || !client) {
        void load();
        return;
      }
      let live = true;
      const open = () => {
        const at = ++reads.current;
        const current = () => live && reads.current === at;
        void openAccounts(
          (refresh) => client.call<AccountsSnapshot>("accounts:list", [refresh]),
          (value) => current() && show(value),
          () => current() && fail(),
        );
      };
      open();
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") open();
      });
      return () => {
        live = false;
        subscription.remove();
      };
    }, [client, load, show, fail, terminal]),
  );
  const signingIn = snapshot?.providers.some((group) => group.accounts.some((account) => account.state === "signing-in"));
  useEffect(() => {
    if (!signingIn) return;
    const timer = setInterval(() => void load(), 1500);
    return () => clearInterval(timer);
  }, [load, signingIn]);
  const mutate = async (method: string, args: string[], providersChanged: boolean) => {
    if (!client) return null;
    reads.current++;
    setBusy(true);
    setError("");
    try {
      const next = await client.call<AccountsSnapshot>(method, args);
      setSnapshot(next);
      if (current && providersChanged) void refreshProviders();
      return next;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update this account. Try again.");
      return null;
    } finally {
      setBusy(false);
    }
  };
  const act = (action: AccountAction, provider: ModelProvider, value: string) =>
    mutate(`accounts:${action}`, [provider, value], action === "select" || action === "remove");
  const rename = (provider: ModelProvider, id: string, label: string) => mutate("accounts:rename", [provider, id, label], false);
  return { snapshot, setSnapshot, error, busy, signingIn: !!signingIn, load, act, rename };
}

export function useAccountScopes(client: Client | null) {
  const [scopes, setScopes] = useState<ProjectAccountScope[] | null>(null);
  const [error, setError] = useState("");
  const reload = useCallback(
    () =>
      client
        ? client.call<ProjectAccountScope[]>("accounts:scopes").then(
            (value) => {
              setScopes(value);
              setError("");
            },
            () => setError("Could not load Projects. Check the computer connection."),
          )
        : Promise.resolve(),
    [client],
  );
  useEffect(() => {
    void reload();
  }, [reload]);
  const afterAssignment = (assignment: AccountAssignment) => {
    setScopes((current) => applyAccountAssignment(current, assignment));
    return reload();
  };
  return { scopes, error, afterAssignment };
}

export function useClientUsage(client: Client | null) {
  const source = useMemo(() => {
    if (!client) return null;
    return {
      read: () => client.call<UsageSnapshot>("usage:accounts:read"),
      cached: () => client.call<UsageSnapshot>("usage:accounts:cached"),
      isActive: () => AppState.currentState === "active",
      subscribe: (usageChanged: () => void, accountsChanged: () => void) => {
        const live = client.live("", {
          onSignal: (signal) => {
            if (signal === "usage") usageChanged();
            if (signal === "accounts") accountsChanged();
          },
          onStatus: (open) => {
            if (open) usageChanged();
          },
        });
        return () => live.close();
      },
    };
  }, [client]);
  return useAccountUsage(source).snapshot;
}
