import { useEffect } from "react";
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

export function useChatWorkSuggestion(client: Client | null, chatId: string) {
  const { snapshot, store, error: readError, loading } = useOrchestrator(client);
  const suggestion = useWorkSuggestion(snapshot, chatId, async (id, action) => {
    if (!client) return;
    await client.call("orchestrator:suggestion:resolve", [id, action]);
    await store?.refresh();
  });
  return { ...suggestion, canResolve: snapshot?.canResolveSuggestions === true, settings: snapshot?.settings, readError, loading, refresh: store?.refresh };
}

export function WorkSuggestionTray({ suggestion }: { suggestion: ReturnType<typeof useChatWorkSuggestion> }) {
  const { entry, accepted, busy, error, act, accept, expanded, toggleBrief, setHovered, canUndo, settings, readError, loading, refresh } = suggestion;
  useEffect(() => () => setHovered(false), [setHovered]);
  const { colors, motionScale } = useTheme();
  const styles = useStyles();
  const reduced = useReducedMotion();
  if (!entry || !settings) return null;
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
        <Mascot size={24} color={settings.mascotColor} avatar={settings.mascotAvatar} />
        <Pressable
          style={{ flex: 1 }}
          disabled={accepted}
          accessibilityRole={accepted ? "text" : "button"}
          accessibilityState={{ expanded }}
          onPress={toggleBrief}
        >
          <Text accessibilityLiveRegion="polite" style={styles.label}>
            {settings.name} · {accepted ? "Accepted as a separate task." : `Separate task? ${entry.title}`}
          </Text>
        </Pressable>
        {suggestion.canResolve && accepted && (
          <PillButton title="Undo" variant="plain" disabled={!!readError || busy || !canUndo} onPress={() => void act("undo")} />
        )}
      </View>
      {expanded && (
        <ScrollView style={{ maxHeight: 120 }}>
          <Text style={styles.label}>
            {entry.brief}
            {"\n"}Permission mode: {entry.permissionMode}
          </Text>
        </ScrollView>
      )}
      {!suggestion.canResolve && <Text style={styles.label}>Read-only on this phone</Text>}
      {suggestion.canResolve && !accepted && (
        <View style={{ flexDirection: "row", gap: space.sm }}>
          <PillButton style={{ flex: 1 }} title="Not now" secondary disabled={!!readError || busy} onPress={() => void act("dismiss")} />
          <PillButton style={{ flex: 1 }} title="Accept" disabled={!!readError || busy} onPress={() => void accept()} />
        </View>
      )}
      {!!readError && <ErrorNotice message={readError} retry={() => void refresh?.()} retryTitle="Refresh" disabled={loading} />}
      {!!error && <ErrorNotice message={error} />}
    </Animated.View>
  );
}
