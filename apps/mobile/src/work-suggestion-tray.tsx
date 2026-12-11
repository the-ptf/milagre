import { Text, View } from "react-native";
import Animated, { FadeInDown, FadeOutDown } from "react-native-reanimated";
import { useWorkSuggestion } from "@milagre/shared/work-suggestion";
import type { Client } from "./client";
import { composerLedge, duration, space } from "./design-tokens";
import { Mascot } from "./mascot";
import { useReducedMotion } from "./motion";
import { PillButton } from "./primitives/pill-button";
import { useTheme } from "./theme";
import { ErrorNotice, useStyles } from "./ui";
import { useOrchestrator } from "./use-orchestrator";

export function WorkSuggestionTray({ client, chatId }: { client: Client; chatId: string }) {
  const { snapshot, store } = useOrchestrator(client);
  const { entry, accepted, busy, error, act, setHovered, canUndo } = useWorkSuggestion(snapshot, chatId, async (id, action) => {
    await client.call("orchestrator:suggestion:resolve", [id, action]);
    await store?.refresh();
  });
  const { colors, motionScale } = useTheme();
  const styles = useStyles();
  const reduced = useReducedMotion();
  if (!entry || !snapshot) return null;
  const ms = Math.round(duration.slow * motionScale);
  return (
    <Animated.View
      key={entry.id}
      entering={reduced ? undefined : FadeInDown.duration(ms)}
      exiting={reduced ? undefined : FadeOutDown.duration(ms)}
      onPointerEnter={(event) => {
        if (event.nativeEvent.pointerType === "mouse") setHovered(true);
      }}
      onPointerLeave={() => setHovered(false)}
      style={{
        ...composerLedge,
        marginHorizontal: space.md,
        padding: space.md,
        paddingBottom: space.xl,
        marginBottom: -space.md,
        backgroundColor: colors.surface,
        borderColor: colors.line,
        gap: space.sm,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
        <Mascot size={24} color={snapshot.settings.mascotColor} avatar={snapshot.settings.mascotAvatar} />
        <Text accessibilityLiveRegion="polite" style={[styles.label, { flex: 1 }]}>
          {snapshot.settings.name} · {accepted ? "Accepted as a separate task." : `Separate task? ${entry.title}`}
        </Text>
        {accepted && <PillButton title="Undo" variant="plain" disabled={busy || !canUndo} onPress={() => void act("undo")} />}
      </View>
      {!accepted && (
        <View style={{ flexDirection: "row", gap: space.sm }}>
          <PillButton style={{ flex: 1 }} title="Not now" secondary disabled={busy} onPress={() => void act("dismiss")} />
          <PillButton style={{ flex: 1 }} title="Accept" disabled={busy} onPress={() => void act("accept")} />
        </View>
      )}
      {!!error && <ErrorNotice message={error} />}
    </Animated.View>
  );
}
