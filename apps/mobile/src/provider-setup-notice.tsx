import { StyleSheet, Text, View } from "react-native";
import { Alert02Icon } from "./icon-data";
import type { ModelProvider } from "@milagre/shared/model";
import { providerSetup } from "@milagre/shared/providers";
import { lineHeight, radius, type } from "./design-tokens";
import { Icon } from "./icons";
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
    <View
      testID="provider-setup"
      accessibilityRole="summary"
      style={{
        gap: 12,
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderRadius: radius.card,
        borderCurve: "continuous",
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.line,
        backgroundColor: colors.surface,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
        <View style={{ paddingTop: 2 }}>
          <Icon icon={Alert02Icon} tone="orange" size={16} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text accessibilityRole="header" style={{ color: colors.ink, fontSize: type.subheadline, fontWeight: "600", lineHeight: lineHeight.subheadline }}>
            {setup.title}
          </Text>
          <Text selectable style={{ color: colors.ink2, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}>
            {setup.detail.split(/`([^`]*)`/).map((part, index) =>
              index % 2 ? (
                <Text key={index} style={{ fontFamily: "Menlo", color: colors.ink }}>
                  {part}
                </Text>
              ) : (
                part
              ),
            )}
          </Text>
        </View>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {setup.accounts && <PillButton size="small" title="Set up account" onPress={onOpenAccounts ?? (() => openSettingsPage("/accounts"))} />}
        <PillButton size="small" title="Check again" secondary onPress={() => void session.refreshProviders()} />
      </View>
    </View>
  );
}
