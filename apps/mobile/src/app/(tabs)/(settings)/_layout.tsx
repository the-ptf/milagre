import type { ReactElement } from "react";
import { Stack } from "expo-router";
import { stackScreenOptions } from "../../../stack-options";
import { useTheme } from "../../../theme";
import { SettingsSplit } from "../../../settings-split";
import { SheetRailScreen, useScopedRailOn } from "../../../side-rail";

export const unstable_settings = { anchor: "settings" };

/**
 * Settings is a tab with a Stack of its own: a page opened from Settings slides in inside the tab and back pops it. On a
 * wide iPad the list sits beside the Stack instead of being its first page (SettingsSplit).
 */
function settingsScreenLayout({ navigation, children }: { navigation: { getState: () => { index: number }; goBack: () => void }; children: ReactElement }) {
  return <SheetRailScreen nav={navigation.getState().index > 0 ? { kind: "back", onPress: navigation.goBack } : undefined}>{children}</SheetRailScreen>;
}

export default function SettingsLayout() {
  const { colors } = useTheme();
  const rail = useScopedRailOn();
  return (
    <Stack
      layout={SettingsSplit}
      screenOptions={{ ...stackScreenOptions(colors), ...(rail ? { headerBackVisible: false } : {}) }}
      screenLayout={settingsScreenLayout}
    >
      <Stack.Screen name="settings" options={{ title: "Settings" }} />
      <Stack.Screen name="computers" options={{ title: "Computers" }} />
      <Stack.Screen name="computer" options={{ title: "" }} />
      <Stack.Screen name="computer-usage" options={{ title: "What Milagre uses" }} />
      <Stack.Screen name="computer-cleanup" options={{ title: "Clean up worktrees" }} />
      <Stack.Screen name="accounts" options={{ title: "Accounts" }} />
      <Stack.Screen name="account" options={{ title: "" }} />
      <Stack.Screen name="usage-limits" options={{ title: "Usage limits" }} />
      <Stack.Screen name="browser-settings" options={{ title: "Browser" }} />
      <Stack.Screen name="appearance" options={{ title: "Appearance" }} />
      <Stack.Screen name="chat-display" options={{ title: "Chat" }} />
      <Stack.Screen name="voice" options={{ title: "Voice" }} />
      <Stack.Screen name="models" options={{ title: "Models" }} />
      <Stack.Screen name="worktrees" options={{ title: "Worktrees" }} />
      <Stack.Screen name="import" options={{ title: "Import from another app" }} />
      <Stack.Screen name="phone-sharing" options={{ title: "Phone & sharing" }} />
      <Stack.Screen name="this-mac" options={{ title: "This computer" }} />
      <Stack.Screen name="dictation-language" options={{ title: "Dictation language" }} />
      <Stack.Screen name="dictation-model" options={{ title: "Speech model" }} />
      <Stack.Screen name="keybindings" options={{ title: "Keybindings" }} />
      <Stack.Screen name="archived" options={{ title: "Archived Chats" }} />
      <Stack.Screen name="notifications" options={{ title: "Notifications" }} />
      <Stack.Screen name="usage" options={{ title: "Plan usage" }} />
      <Stack.Screen name="token-usage" options={{ title: "Token usage" }} />
      <Stack.Screen name="skills" options={{ title: "Skills" }} />
      <Stack.Screen name="skill" options={{ title: "Skill" }} />
      <Stack.Screen name="mcp" options={{ title: "MCP" }} />
      <Stack.Screen name="mcp-server" />
      <Stack.Screen name="secrets" options={{ title: "Secrets" }} />
      <Stack.Screen name="secret" options={{ title: "" }} />
      <Stack.Screen name="secret-form" options={{ title: "Add secret" }} />
      <Stack.Screen name="connector" options={{ title: "" }} />
      <Stack.Screen name="connector-gallery" options={{ title: "Browse services" }} />
      <Stack.Screen name="experimental" options={{ title: "Church" }} />
      <Stack.Screen name="babysit-prs" options={{ title: "Babysit PRs" }} />
      <Stack.Screen name="orchestrator-settings" options={{ title: "Angelo" }} />
      <Stack.Screen name="orchestrator-memory" options={{ title: "Memory" }} />
      <Stack.Screen name="simlock" options={{ title: "Simlock devices" }} />
      <Stack.Screen name="computer-use" options={{ title: "Computer use" }} />
      <Stack.Screen name="project-settings" options={{ title: "Project" }} />
      <Stack.Screen name="published-pages" />
      <Stack.Screen name="design-system" options={{ title: "Design system" }} />
      <Stack.Screen name="design-system-page" options={{ title: "" }} />
    </Stack>
  );
}
