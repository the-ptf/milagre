import { Stack, useLocalSearchParams } from "expo-router";
import { SettingsScroll } from "../../../../settings-find";
import { angeloPage } from "../../../../orchestrator-pages";
import { AngeloSettingsPage } from "../../../../orchestrator-settings-pages";

export default function AngeloSettingsScreen() {
  const page = angeloPage(useLocalSearchParams<{ page: string }>().page);
  if (!page) return null;
  return (
    <>
      <Stack.Screen options={{ title: page.title }} />
      <SettingsScroll automaticallyAdjustKeyboardInsets>
        <AngeloSettingsPage id={page.id} />
      </SettingsScroll>
    </>
  );
}
