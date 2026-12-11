import { Text, View } from "react-native";
import { router } from "expo-router";
import { ORCHESTRATOR_DEFAULTS } from "@milagre/shared/orchestrator";
import { space } from "./design-tokens";
import { AvatarPicker } from "./orchestrator-section";
import { PillButton, SheetBody, useStyles } from "./ui";
import { useOrchestrator } from "./use-orchestrator";
import { useOrchestratorClient } from "./use-orchestrator-client";

/** Angelo's name, mascot shape and colour from the home computer, its defaults until they load. */
export function useAngeloLook() {
  const settings = useOrchestrator(useOrchestratorClient().client).snapshot?.settings;
  return {
    name: settings?.name ?? ORCHESTRATOR_DEFAULTS.name,
    avatar: settings?.mascotAvatar ?? ORCHESTRATOR_DEFAULTS.mascotAvatar,
    color: settings?.mascotColor ?? ORCHESTRATOR_DEFAULTS.mascotColor,
  };
}

/** Picks Angelo's avatar from a message's `@Angelo` tag; the pick saves on the home computer and the sheet closes. */
export function AngeloAvatarSheet() {
  const styles = useStyles();
  const { client } = useOrchestratorClient();
  const { snapshot, store } = useOrchestrator(client);
  const settings = snapshot?.settings;
  const name = settings?.name ?? ORCHESTRATOR_DEFAULTS.name;
  return (
    <SheetBody style={{ gap: space.xl }}>
      <Text accessibilityRole="header" numberOfLines={1} style={[styles.sheetTitle, { textAlign: "center" }]}>
        {`${name}'s avatar`}
      </Text>
      {settings && store ? (
        <View style={{ alignItems: "center" }}>
          <AvatarPicker
            avatar={settings.mascotAvatar}
            color={settings.mascotColor}
            onPick={(mascotAvatar) => {
              void store.saveSettings({ mascotAvatar }).catch(() => {});
              router.back();
            }}
          />
        </View>
      ) : (
        <Text style={[styles.muted, { textAlign: "center" }]}>Connect to your computer to change the avatar.</Text>
      )}
      <PillButton size="large" title="Cancel" variant="plain" muted onPress={() => router.back()} />
    </SheetBody>
  );
}
