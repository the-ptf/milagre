import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { router } from "expo-router";
import { ASSISTANT_TASK_ID } from "@milagre/shared/orchestrator";
import { allComputers } from "./all-computers";
import { lineHeight, radius, space, type } from "./design-tokens";
import { ArrowDown01Icon } from "./icon-data";
import { Icon } from "./icons";
import { useTheme } from "./theme";
import { pressStyle } from "./ui";

export function chatTopLayout(barBottom: number, bookmarked: boolean, taskId: string | undefined, offline: boolean, saved: boolean, owner?: string) {
  const belowBookmark = barBottom + (bookmarked ? 48 : 0);
  if (!taskId || taskId === ASSISTANT_TASK_ID) return { strip: null, topClear: bookmarked ? belowBookmark : barBottom + 32 };
  return { strip: { taskId, offline, saved, owner, top: belowBookmark + 4 }, topClear: belowBookmark + (offline ? 96 : 44) };
}

export function TaskStrip({
  taskId,
  offline,
  saved,
  retry,
  owner,
  top,
  hostId,
  computer,
}: {
  taskId: string;
  owner?: string;
  saved: boolean;
  retry: () => Promise<string | undefined>;
  offline: boolean;
  top: number;
  hostId: string;
  computer: string;
}) {
  const { colors } = useTheme();
  const [retryError, setRetryError] = useState("");
  const reconnect = async () => {
    setRetryError("");
    try {
      const [pageError] = await Promise.all([retry(), allComputers.refreshHosts([hostId])]);
      if (pageError) setRetryError("Couldn't load this Chat.");
    } catch {
      setRetryError(`Couldn't reconnect to ${computer}.`);
    }
  };
  const lastSeen = allComputers.viewOf(hostId)?.lastSuccess;
  const seen = offline && lastSeen ? new Date(lastSeen).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" }) : null;
  const label = { color: colors.ink, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "600" } as const;
  return (
    <View pointerEvents="box-none" style={{ position: "absolute", top, left: space.gutter, right: space.gutter, alignItems: "center" }}>
      <View
        style={{
          backgroundColor: colors.surface,
          borderRadius: offline ? radius.control : radius.full,
          borderCurve: "continuous",
          paddingHorizontal: space.md,
          maxWidth: 440,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Angelo task details"
            hitSlop={4}
            onPress={() => router.push({ pathname: "/orchestrator-task", params: { id: taskId, from: "chat", owner } })}
            style={({ pressed }) => [{ flexDirection: "row", alignItems: "center", gap: space.xs, minHeight: 32 }, pressStyle({ pressed })]}
          >
            <Text style={label}>Angelo task</Text>
            <Icon icon={ArrowDown01Icon} size={16} tone="ink2" />
          </Pressable>
          {offline && (
            <Pressable accessibilityRole="button" hitSlop={6} onPress={reconnect}>
              <Text style={label}>Try again</Text>
            </Pressable>
          )}
        </View>
        {offline && (
          <Text style={{ color: colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote, paddingBottom: space.md }}>
            {saved ? "Saved copy." : "No saved messages for this Chat."}{" "}
            {retryError || (seen ? `Last connected to ${computer} on ${seen}.` : `${computer} is offline.`)} You can queue a message.
          </Text>
        )}
      </View>
    </View>
  );
}
