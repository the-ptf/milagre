import { useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import type { IdeaAction, OrchestratorIdea } from "@milagre/shared/orchestrator-ideas";
import { lineHeight, space, type } from "./design-tokens";
import { MoreHorizontalIcon } from "./icon-data";
import { Icon } from "./icons";
import { PillButton } from "./primitives/pill-button";
import { DISABLED_OPACITY, PullDown } from "./ui";
import { useTheme } from "./theme";

const RESOLVED: Record<Exclude<OrchestratorIdea["status"], "open">, string> = {
  accepted: "Doing it",
  dismissed: "Not now",
  later: "I'll ask again tomorrow",
  never: "Won't suggest this again",
};

/** Do it, Not now and the more menu under an idea Angelo proposed; once answered, what was said and an Undo. */
export function IdeaActions({ idea, resolve }: { idea: OrchestratorIdea; resolve: (action: IdeaAction) => Promise<unknown> }) {
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  const run = (action: IdeaAction) => {
    setBusy(true);
    resolve(action)
      .catch((error: Error) => Alert.alert("Couldn't do that", error.message || "Try again."))
      .finally(() => setBusy(false));
  };
  if (idea.status !== "open")
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
        <Text style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>{RESOLVED[idea.status]}</Text>
        <Pressable
          testID="idea-undo"
          accessibilityRole="button"
          accessibilityLabel="Undo"
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          hitSlop={12}
          onPress={() => run("undo")}
          style={{ opacity: busy ? DISABLED_OPACITY.control : 1 }}
        >
          <Text style={{ color: colors.ink, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "600" }}>Undo</Text>
        </Pressable>
      </View>
    );
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
      <View testID="idea-accept">
        <PillButton title="Do it" size="small" disabled={busy} accessibilityLabel="Do it" onPress={() => run("accept")} />
      </View>
      <View testID="idea-dismiss">
        <PillButton title="Not now" size="small" secondary disabled={busy} accessibilityLabel="Not now" onPress={() => run("dismiss")} />
      </View>
      <View testID="idea-more">
        <PullDown
          label="More options for this idea"
          style={{ width: 44, height: 44 }}
          nativeTrigger={{ systemImage: "ellipsis", disabled: busy, iconSize: 20 }}
          sections={[
            {
              items: [
                { id: "later", title: "Ask me tomorrow", systemImage: "clock", disabled: busy },
                { id: "never", title: "Don't suggest like this", systemImage: "hand.raised", disabled: busy },
              ],
            },
          ]}
          onSelect={(id) => {
            if (id === "later" || id === "never") run(id);
          }}
        >
          <View
            accessible
            accessibilityRole="button"
            accessibilityLabel="More options for this idea"
            accessibilityState={{ disabled: busy }}
            style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
          >
            <Icon icon={MoreHorizontalIcon} size={20} tone="ink2" />
          </View>
        </PullDown>
      </View>
    </View>
  );
}
