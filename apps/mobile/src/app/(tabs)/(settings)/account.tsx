import { Stack, useLocalSearchParams } from "expo-router";
import { Text } from "react-native";
import type { ModelProvider } from "@milagre/shared/model";
import { managedProvider, rowKey } from "@milagre/shared/account-list";
import { providerName } from "@milagre/shared/providers";
import { AccountDetail, TerminalDetail } from "../../../account-detail";
import { useAccounts, useAccountsComputer } from "../../../accounts-data";
import { SettingsScroll } from "../../../settings-find";
import { InlineError, useStyles } from "../../../ui";

export default function AccountScreen() {
  const styles = useStyles();
  const params = useLocalSearchParams<{ provider: string; id: string; hostId?: string }>();
  const provider = params.provider as ModelProvider;
  const computer = useAccountsComputer(params.hostId);
  const accounts = useAccounts(computer.client, computer.current, { terminal: true });
  const group = accounts.snapshot?.providers.find((entry) => entry.provider === provider);
  const account = group?.accounts.find((entry) => entry.id === params.id);
  const managed = group ? managedProvider(group) : false;
  return (
    <>
      <Stack.Screen options={{ title: managed ? "Account" : providerName(provider) }} />
      <SettingsScroll>
        {!accounts.snapshot ? (
          accounts.error ? (
            <InlineError message={accounts.error} />
          ) : (
            <Text style={styles.muted}>Checking accounts…</Text>
          )
        ) : group && !managed ? (
          <TerminalDetail provider={provider} snapshot={accounts.snapshot} computerName={computer.name} />
        ) : account ? (
          <AccountDetail
            key={`${computer.client?.url}:${rowKey(provider, account.id)}`}
            client={computer.client}
            current={computer.current}
            provider={provider}
            account={account}
            snapshot={accounts.snapshot}
            busy={accounts.busy}
            error={accounts.error}
            computerName={computer.name}
            act={accounts.act}
            rename={accounts.rename}
            onSnapshot={accounts.setSnapshot}
          />
        ) : (
          <Text style={styles.muted}>This account is no longer on {computer.name}.</Text>
        )}
      </SettingsScroll>
    </>
  );
}
