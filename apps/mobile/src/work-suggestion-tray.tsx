import { Pressable, ScrollView, Text, View } from "react-native";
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

export function WorkSuggestionTray({ client, chatId, hidden }: { client: Client; chatId: string; hidden: boolean }) {
  const { snapshot, store, error: readError, loading } = useOrchestrator(client);
  const { entry, accepted, busy, error, act, accept, expanded, toggleBrief, setHovered, canUndo } = useWorkSuggestion(
    snapshot,
    chatId,
    async (id, action) => {
      await client.call("orchestrator:suggestion:resolve", [id, action]);
      await store?.refresh();
    },
    hidden,
  );
  const { colors, motionScale } = useTheme();
  const styles = useStyles();
  const reduced = useReducedMotion();
  if (hidden || !entry || !snapshot) return null;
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
        <Pressable
          style={{ flex: 1 }}
          disabled={accepted}
          accessibilityRole={accepted ? "text" : "button"}
          accessibilityState={{ expanded }}
          onPress={toggleBrief}
        >
          <Text accessibilityLiveRegion="polite" style={styles.label}>
            {snapshot.settings.name} · {accepted ? "Accepted as a separate task." : `Separate task? ${entry.title}`}
          </Text>
        </Pressable>
        {accepted && <PillButton title="Undo" variant="plain" disabled={!!readError || busy || !canUndo} onPress={() => void act("undo")} />}
      </View>
      {expanded && (
        <ScrollView style={{ maxHeight: 120 }}>
          <Text style={styles.label}>
            {entry.brief}
            {"\n"}Permission mode: {entry.permissionMode}
          </Text>
        </ScrollView>
      )}
      {!accepted && (
        <View style={{ flexDirection: "row", gap: space.sm }}>
          <PillButton style={{ flex: 1 }} title="Not now" secondary disabled={!!readError || busy} onPress={() => void act("dismiss")} />
          <PillButton style={{ flex: 1 }} title="Accept" disabled={!!readError || busy} onPress={() => void accept()} />
        </View>
      )}
      {!!readError && <ErrorNotice message={readError} retry={() => void store?.refresh()} retryTitle="Refresh" disabled={loading} />}
      {!!error && <ErrorNotice message={error} />}
    </Animated.View>
  );
}
