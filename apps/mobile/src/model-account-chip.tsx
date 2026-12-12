import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Alert, Text, View } from "react-native";
import { router } from "expo-router";
import type { ModelProvider, ProjectAccountsSnapshot } from "@milagre/shared/model";
import { accountType, providerName } from "@milagre/shared/providers";
import { UserIcon } from "./icon-data";
import { Icon } from "./icons";
import type { Client } from "./client";
import { useSession } from "./session";
import { useTheme } from "./theme";
import { DISABLED_OPACITY, ErrorNotice, PullDown } from "./ui";
import { hitSlopFor, lineHeight, type } from "./design-tokens";

const DEFAULT = "__default__";
const MANAGE = "__manage__";

/** The Project's account for the picked provider, in the model sheet's footer as on desktop. Picking one applies at once. */
export function ModelAccountChip({ client, scopeKey, provider }: { client: Client; scopeKey: string; provider: ModelProvider }) {
  const { colors } = useTheme();
  const session = useSession();
  const [held, setHeld] = useState<{ client: Client; value: ProjectAccountsSnapshot } | null>(null);
  const snapshot = held?.client === client && held.value.scopeKey === scopeKey ? held.value : null;
  const active = useRef<Client | null>(null);
  useLayoutEffect(() => {
    active.current = client;
    return () => {
      active.current = null;
    };
  }, [client]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const request = useRef(0);
  const load = useCallback(async () => {
    if (active.current !== client) return;
    const version = ++request.current;
    try {
      const value = await client.call<ProjectAccountsSnapshot | null>("accounts:scope", [scopeKey, false]);
      if (version === request.current) {
        setHeld(value ? { client, value } : null);
        setError(false);
      }
    } catch (failure) {
      if (version !== request.current) return;
      setHeld(null);
      const unsupported = failure instanceof Error && ["Unknown command: accounts:scope", "Command is not available from mobile"].includes(failure.message);
      setError(!unsupported);
    }
  }, [client, scopeKey]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads the snapshot the chip shows
    void load();
    return () => {
      request.current++;
    };
  }, [load, session.providerRevision]);
  const group = snapshot?.providers.find((item) => item.provider === provider);
  if (error) return <ErrorNotice message="Could not load accounts." retry={() => void load()} retryTitle="Retry" />;
  if (!group) return null;
  const fallback = group.accounts.find((account) => account.id === group.defaultId);
  const assigned = group.accounts.find((account) => account.id === group.accountId);
  const shown = group.accountId === null ? fallback : assigned;
  const name = group.accountId !== null && (!assigned || assigned.missing) ? "Unavailable account" : shown?.email || shown?.label || "Computer default";
  const assign = async (id: string | null) => {
    if (active.current !== client) return;
    const version = ++request.current;
    setBusy(true);
    try {
      const value = await client.call<ProjectAccountsSnapshot>("accounts:assign", [scopeKey, provider, id]);
      if (version === request.current) setHeld({ client, value });
      if (active.current === client) void session.refreshProviders();
    } catch (failure) {
      if (active.current !== client) return;
      Alert.alert("Could not change account", failure instanceof Error ? failure.message : "Check the computer connection and try again.", [
        { text: "Cancel", style: "cancel" },
        { text: "Retry", onPress: () => void assign(id) },
      ]);
      void load();
    } finally {
      setBusy(false);
    }
  };
  return (
    <PullDown
      label={`${providerName(provider)} account`}
      hitSlop={hitSlopFor(32)}
      sections={[
        {
          items: [
            {
              id: DEFAULT,
              title: fallback?.email || fallback?.label || "Computer default",
              subtitle: "Default",
              checked: group.accountId === null,
              disabled: busy,
            },
            ...group.accounts
              .filter((account) => !account.missing)
              .map((account) => ({
                id: account.id,
                title: account.email || account.label,
                subtitle: account.state === "ready" ? (accountType(account.plan) ?? undefined) : "Not signed in",
                checked: group.accountId === account.id,
                disabled: busy || account.state !== "ready",
              })),
          ],
        },
        { items: [{ id: MANAGE, title: "Manage accounts…", systemImage: "gearshape" }] },
      ]}
      onSelect={(id) => {
        if (active.current !== client) return;
        if (id === MANAGE) router.push({ pathname: "/accounts", params: { hostId: client.url } });
        else void assign(id === DEFAULT ? null : id);
      }}
    >
      <View style={{ minHeight: 32, paddingHorizontal: 8, flexDirection: "row", alignItems: "center", gap: 4, opacity: busy ? DISABLED_OPACITY.row : 1 }}>
        <Icon icon={UserIcon} tone="ink2" size={16} />
        <Text numberOfLines={1} style={{ maxWidth: 140, color: colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "500" }}>
          {name}
        </Text>
      </View>
    </PullDown>
  );
}
