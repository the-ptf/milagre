import { useCallback, useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { router } from "expo-router";
import type { ModelProvider, ProjectAccountsSnapshot } from "@milagre/shared/model";
import { accountType, providerName } from "@milagre/shared/providers";
import { UserIcon } from "./icon-data";
import { Icon } from "./icons";
import { useSession } from "./session";
import { useTheme } from "./theme";
import { DISABLED_OPACITY, PullDown } from "./ui";
import { hitSlopFor, lineHeight, type } from "./design-tokens";

const DEFAULT = "__default__";
const MANAGE = "__manage__";

/** The Project's account for the picked provider, in the model sheet's footer as on desktop. Picking one applies at once. */
export function ModelAccountChip({ scopeKey, provider }: { scopeKey: string; provider: ModelProvider }) {
  const { colors } = useTheme();
  const session = useSession();
  const client = session.client;
  const [snapshot, setSnapshot] = useState<ProjectAccountsSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const request = useRef(0);
  const load = useCallback(async () => {
    if (!client) return;
    const version = ++request.current;
    try {
      const value = await client.call<ProjectAccountsSnapshot>("accounts:scope", [scopeKey, false]);
      if (version === request.current) {
        setSnapshot(value);
        setError(false);
      }
    } catch {
      if (version === request.current) setError(true);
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
  if (!client || error || !group) return null;
  const fallback = group.accounts.find((account) => account.id === group.defaultId);
  const assigned = group.accounts.find((account) => account.id === group.accountId);
  const shown = group.accountId === null ? fallback : assigned;
  const name = group.accountId !== null && (!assigned || assigned.missing) ? "Unavailable account" : shown?.email || shown?.label || "Computer default";
  const assign = async (id: string | null) => {
    const version = ++request.current;
    setBusy(true);
    try {
      const value = await client.call<ProjectAccountsSnapshot>("accounts:assign", [scopeKey, provider, id]);
      if (version === request.current) setSnapshot(value);
      void session.refreshProviders();
    } catch {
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
        if (id === MANAGE) router.push("/accounts");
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
