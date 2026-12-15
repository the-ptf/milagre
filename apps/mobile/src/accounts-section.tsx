import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { accountRows, accountStatus, accountTitle, listedTerminalRows, rowKey } from "@milagre/shared/account-list";
import { providerName } from "@milagre/shared/providers";
import { TONE_INK, useAccounts } from "./accounts-data";
import type { Client } from "./client";
import { Icon, ProviderLogo } from "./icons";
import { Tick02Icon } from "./icon-data";
import { radius } from "./design-tokens";
import { useTheme } from "./theme";
import type { ModelProvider } from "@milagre/shared/model";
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

function AccountLogo({ provider, isDefault }: { provider: ModelProvider; isDefault: boolean }) {
  const { colors } = useTheme();
  return (
    <View>
      <ProviderLogo provider={provider} size={24} />
      {isDefault ? (
        <View
          testID="default-badge"
          style={{
            position: "absolute",
            right: -6,
            bottom: -6,
            width: 16,
            height: 16,
            borderRadius: radius.full,
            borderWidth: 2,
            borderColor: colors.surface,
            backgroundColor: colors.green,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon icon={Tick02Icon} color={colors.onGreen} size={12} strokeWidth={2.5} />
        </View>
      ) : null}
    </View>
  );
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
                accessibilityLabel={[accountTitle(provider, account), isDefault ? "Default" : null, status.label].filter(Boolean).join(". ")}
                leading={<AccountLogo provider={provider} isDefault={isDefault} />}
                onPress={() => open(provider, account.id)}
              />
            );
          })}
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
