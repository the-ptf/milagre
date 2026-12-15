import { Stack } from "expo-router";
import { GlassesModeSection } from "../../../glasses-mode-section";
import { SettingsScroll } from "../../../settings-find";

export default function MetaGlassesScreen() {
  return (
    <>
      <Stack.Screen options={{ title: "Meta glasses" }} />
      <SettingsScroll>
        <GlassesModeSection />
      </SettingsScroll>
    </>
  );
}
