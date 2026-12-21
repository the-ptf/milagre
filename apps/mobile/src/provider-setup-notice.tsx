import { Text, View } from "react-native";
import type { ModelProvider } from "@milagre/shared/model";
import { providerSetup } from "@milagre/shared/providers";
import { NoticeCard } from "./notice-card";
import { useSession } from "./session";
import { useTheme } from "./theme";
import { PillButton, useAnnounce } from "./ui";
import { openSettingsPage } from "./tab-navigation";

/** Above the Chat composer: the next turn's provider isn't signed in or installed, and how to fix it. */
export function ProviderSetupNotice({ provider, onOpenAccounts }: { provider: ModelProvider; onOpenAccounts?: () => void }) {
  const { colors } = useTheme();
  const session = useSession();
  const setup = providerSetup(provider, session.cliStatus);
  useAnnounce(setup ? `${setup.title}. ${setup.detail.replaceAll("`", "")}` : "", { onMount: true });
  if (!setup) return null;
  return (
    <NoticeCard
      testID="provider-setup"
      accessibilityRole="summary"
      title={setup.title}
      selectable
      detail={setup.detail.split(/`([^`]*)`/).map((part, index) =>
        index % 2 ? (
          <Text key={index} style={{ fontFamily: "Menlo", color: colors.ink }}>
            {part}
          </Text>
        ) : (
          part
        ),
      )}
    >
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {setup.accounts && <PillButton size="small" title="Set up account" onPress={onOpenAccounts ?? (() => openSettingsPage("/accounts"))} />}
        <PillButton size="small" title="Check again" secondary onPress={() => void session.refreshProviders()} />
      </View>
    </NoticeCard>
  );
}
