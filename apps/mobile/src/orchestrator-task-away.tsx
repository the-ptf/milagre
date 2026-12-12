import { Text, View } from "react-native";
import { LaptopIcon } from "./icon-data";
import { lineHeight, radius, space, type } from "./design-tokens";
import { Icon } from "./icons";
import { awayCopy, type TaskAway } from "./orchestrator-board";
import { PillButton } from "./ui";
import { useTheme } from "./theme";

/** Names the computer a task's Chat is on when this phone can't reach it, and says what still works. */
export function TaskAwayNotice({ away, saved, inChat, retry }: { away: TaskAway; saved: boolean; inChat: boolean; retry: () => void }) {
  const { colors } = useTheme();
  const copy = awayCopy(away, saved, inChat);
  return (
    <View style={{ backgroundColor: colors.surface, borderRadius: radius.control, borderCurve: "continuous", padding: space.lg, gap: space.sm }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
        <Icon icon={LaptopIcon} tone="ink2" size={16} />
        <Text style={{ flex: 1, color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "600" }}>{copy.title}</Text>
      </View>
      <Text style={{ color: colors.ink2, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}>{copy.body}</Text>
      {away.reason === "offline" && <PillButton title="Try again" size="small" variant="tinted" onPress={retry} style={{ alignSelf: "flex-start" }} />}
    </View>
  );
}
