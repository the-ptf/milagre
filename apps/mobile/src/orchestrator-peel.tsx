import { Alert, Text, View } from "react-native";
import { router } from "expo-router";
import { lineHeight, radius, space, type } from "./design-tokens";
import { ArrowDown01Icon } from "./icon-data";
import { Icon } from "./icons";
import { Mascot } from "./mascot";
import { openSettingsPage } from "./tab-navigation";
import { useTheme } from "./theme";
import { PullDown } from "./ui";
import { peelSections } from "./orchestrator-peel-menu";

export type PeelProps = {
  name: string;
  color: string;
  needs: number;
  /** Included Projects, once read. */
  projects: number | null;
  board: boolean;
  onAssistant: () => Promise<void>;
};

function select(id: string, onAssistant: () => Promise<void>) {
  if (id === "assistant") void onAssistant().catch((error: Error) => Alert.alert("Couldn't open the Chat", error.message));
  else if (id === "profile") router.push("/orchestrator-profile");
  else if (id === "waiting") router.push("/orchestrator-tasks");
  else if (id === "settings") openSettingsPage("/orchestrator-settings");
  else if (id === "today") router.push("/orchestrator-today");
  else if (id === "board") router.push("/orchestrator-board");
  else if (id === "routines") router.push({ pathname: "/routines", params: { scope: "orchestrator" } });
}

/** The phone's Angelo Peel: avatar, name and waiting count in a centred capsule that opens desktop's Angelo menu. */
export function AngeloPeel({ name, color, needs, projects, board, onAssistant }: PeelProps) {
  const { colors } = useTheme();
  return (
    <PullDown
      label={needs > 0 ? `${name}, ${needs} waiting for you` : name}
      sections={() => peelSections({ name, needs, projects, board })}
      onSelect={(id) => select(id, onAssistant)}
      hitSlop={{ top: 2, bottom: 2 }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
          height: 40,
          paddingLeft: space.sm,
          paddingRight: space.md,
          borderRadius: radius.full,
          backgroundColor: colors.surface,
          boxShadow: colors.shadowCard,
        }}
      >
        <Mascot size={26} color={color || undefined} />
        <Text
          numberOfLines={1}
          style={{ flexShrink: 1, maxWidth: 160, color: colors.ink, fontSize: type.callout, lineHeight: lineHeight.callout, fontWeight: "600" }}
        >
          {name}
        </Text>
        {needs > 0 ? (
          <View
            style={{
              minWidth: 20,
              height: 20,
              paddingHorizontal: space.xs,
              borderRadius: radius.full,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: colors.orangeTint,
            }}
          >
            <Text
              allowFontScaling={false}
              style={{ color: colors.orangeInk, fontSize: type.caption1, lineHeight: lineHeight.caption1, fontWeight: "600", fontVariant: ["tabular-nums"] }}
            >
              {needs}
            </Text>
          </View>
        ) : null}
        <Icon icon={ArrowDown01Icon} tone="ink3" size={12} />
      </View>
    </PullDown>
  );
}
