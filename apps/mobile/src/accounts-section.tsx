import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { accountRows, accountStatus, accountTitle, listedTerminalRows, rowKey } from "@milagre/shared/account-list";
import { providerName } from "@milagre/shared/providers";
import { TONE_INK, useAccounts } from "./accounts-data";
import type { Client } from "./client";
import { ProviderLogo } from "./icons";
import { Group, InlineError, ListRow, useStyles } from "./ui";

function useAutoSwitch(client: Client | null) {
  const [autoSwitch, setAutoSwitch] = useState<boolean | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (!client) return;
      let live = true;
      client.call<{ autoSwitch: boolean } | null>("limits:auto-switch:read", []).then(
        (value) => live && setAutoSwitch(value ? value.autoSwitch === true : null),
        () => live && setAutoSwitch(null),
      );
      return () => {
        live = false;
      };
    }, [client]),
  );
  return autoSwitch;
}

export function AccountsSection({ client, current, hostId, computerName }: { client: Client | null; current: boolean; hostId?: string; computerName: string }) {
  const styles = useStyles();
  const { snapshot, error } = useAccounts(client, current, { terminal: true });
  const autoSwitch = useAutoSwitch(client);
  if (!client) return <Text style={styles.muted}>Connect to a computer to manage its accounts.</Text>;
  const rows = accountRows(snapshot);
  const terminals = listedTerminalRows(snapshot);
  const open = (provider: string, id: string) => router.push({ pathname: "/account", params: { provider, id, ...(hostId ? { hostId } : {}) } });
  return (
    <View style={{ gap: 24 }}>
      <InlineError message={error} />
      {!snapshot && !error ? <Text style={styles.muted}>Checking accounts…</Text> : null}
      {snapshot ? (
        <Group title={`Accounts on ${computerName}`} footer={`Add accounts from Milagre on ${computerName}.`}>
          {rows.map(({ provider, account, isDefault }) => {
            const status = accountStatus(provider, account, snapshot.providers.find((group) => group.provider === provider)?.installed !== false);
            return (
              <ListRow
                key={rowKey(provider, account.id)}
                title={accountTitle(provider, account)}
                subtitle={status.label}
                subtitleTone={TONE_INK[status.tone]}
                value={isDefault ? "Default" : undefined}
                leading={<ProviderLogo provider={provider} size={24} />}
                onPress={() => open(provider, account.id)}
              />
            );
          })}
        </Group>
      ) : null}
      {terminals.length ? (
        <Group title="Signed in from a terminal">
          {terminals.map((row) => (
            <ListRow
              key={row.provider}
              title={providerName(row.provider)}
              subtitle={row.detail}
              subtitleTone={TONE_INK[row.tone]}
              leading={<ProviderLogo provider={row.provider} size={24} />}
              onPress={() => open(row.provider, "default")}
            />
          ))}
        </Group>
      ) : null}
      {autoSwitch !== null ? (
        <Group title="Rules">
          <ListRow
            title="Usage limits"
            value={autoSwitch ? "Auto-switch on" : "Auto-switch off"}
            onPress={() => router.push({ pathname: "/usage-limits", params: hostId ? { hostId } : {} })}
          />
        </Group>
      ) : null}
    </View>
  );
}
