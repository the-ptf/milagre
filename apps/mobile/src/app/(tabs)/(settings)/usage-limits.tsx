import { useLocalSearchParams } from "expo-router";
import { UsageLimitsSection } from "../../../limit-switch-section";
import { useAccounts, useAccountsComputer } from "../../../accounts-data";
import { SettingsScroll } from "../../../settings-find";

export default function UsageLimitsScreen() {
  const { hostId } = useLocalSearchParams<{ hostId?: string }>();
  const computer = useAccountsComputer(hostId);
  const { snapshot } = useAccounts(computer.client, computer.current);
  return (
    <SettingsScroll>
      <UsageLimitsSection client={computer.client} snapshot={snapshot} />
    </SettingsScroll>
  );
}
