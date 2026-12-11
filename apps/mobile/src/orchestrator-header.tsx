import { useMemo } from "react";
import { Alert, Platform, Pressable, Text, View } from "react-native";
import { Stack, router } from "expo-router";
import { MoreHorizontalIcon, PanelRightCloseIcon, PanelRightOpenIcon } from "./icon-data";
import { mix } from "@milagre/shared/themes";
import { lineHeight, radius, space, type } from "./design-tokens";
import { Mascot } from "./mascot";
import { toggleSide } from "./orchestrator-side-pane";
import { useTheme } from "./theme";
import { Icon } from "./icons";
import { HeaderButton, PullDown, pressStyle, type MenuSection } from "./ui";
import { HeaderAction, HeaderActionGroup } from "./primitives/header-action-group";
import { RailToolbar } from "./side-rail";
import { openSettingsPage } from "./tab-navigation";

const menu = (name: string) =>
  [
    { id: "assistant", title: `Open ${name}'s Chat`, systemImage: "bubble.left.and.text.bubble.right" },
    { id: "profile", title: "View Profile", systemImage: "person.crop.circle" },
    { id: "settings", title: "Settings", systemImage: "gearshape" },
    { id: "board", title: "Board", systemImage: "rectangle.split.3x1" },
    { id: "routines", title: "Routines", systemImage: "clock.arrow.circlepath" },
  ] as const;

function choose(id: string, onAssistant: () => Promise<void>) {
  if (id === "assistant") void onAssistant().catch((error: Error) => Alert.alert("Couldn't open the Chat", error.message));
  else if (id === "profile") router.push("/orchestrator-profile");
  else if (id === "settings") openSettingsPage("/orchestrator-settings");
  else if (id === "board") router.push("/orchestrator-board");
  else if (id === "routines") router.push({ pathname: "/routines", params: { scope: "orchestrator" } });
}

function Capsule({ name, color, needs }: { name: string; color: string; needs: number }) {
  const { colors } = useTheme();
  const asking = needs > 0;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={asking ? `${name}, ${needs} waiting for you` : `${name}, profile`}
      onPress={() => router.push(asking ? "/orchestrator-tasks" : "/orchestrator-profile")}
      style={({ pressed }) => [
        {
          flexDirection: "row",
          alignItems: "center",
          gap: space.md,
          height: 40,
          paddingLeft: space.md,
          paddingRight: space.lg,
          borderRadius: radius.full,
          backgroundColor: asking ? mix(colors.surface, colors.orange, 0.18) : colors.surface,
          boxShadow: asking ? undefined : colors.shadowCard,
        },
        pressStyle({ pressed }),
      ]}
    >
      <View>
        <Mascot size={24} color={color || undefined} />
        {asking ? (
          <View
            style={{
              position: "absolute",
              top: -7,
              right: -8,
              width: 15,
              height: 15,
              borderRadius: radius.full,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: colors.surface,
              borderWidth: 1,
              borderColor: colors.lineStrong,
            }}
          >
            <Text allowFontScaling={false} style={{ color: colors.orangeInk, fontSize: type.caption2, lineHeight: lineHeight.caption2, fontWeight: "600" }}>
              ?
            </Text>
          </View>
        ) : null}
      </View>
      <Text numberOfLines={1} style={{ maxWidth: 160, color: colors.ink, fontSize: type.callout, lineHeight: lineHeight.callout, fontWeight: "600" }}>
        {name}
      </Text>
      {asking ? (
        <View
          style={{
            position: "absolute",
            top: -5,
            right: -5,
            minWidth: 20,
            height: 20,
            paddingHorizontal: space.xs,
            borderRadius: radius.full,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: colors.orangeInk,
            borderWidth: 2,
            borderColor: colors.page,
          }}
        >
          <Text
            allowFontScaling={false}
            style={{ color: colors.onOrange, fontSize: type.caption1, lineHeight: lineHeight.caption1, fontWeight: "600", fontVariant: ["tabular-nums"] }}
          >
            {needs}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

const sideLabel = (open: boolean) => (open ? "Hide the side panel" : "Show the side panel");

function MoreMenu({ name, board, side, onAssistant }: { name: string; board: boolean; side: boolean | null; onAssistant: () => Promise<void> }) {
  const items = menu(name).filter((item) => board || item.id !== "board");
  const sections: MenuSection[] = [{ items: items.map((item) => ({ ...item })) }];
  const rail = (
    <HeaderActionGroup>
      {side !== null ? <HeaderAction label={sideLabel(side)} icon={side ? PanelRightCloseIcon : PanelRightOpenIcon} onPress={toggleSide} /> : null}
      <PullDown label="More" sections={sections} onSelect={(id) => choose(id, onAssistant)}>
        <HeaderAction label="More" icon={MoreHorizontalIcon} />
      </PullDown>
    </HeaderActionGroup>
  );
  return (
    <RailToolbar rail={rail}>
      {Platform.OS === "ios" ? (
        <Stack.Toolbar placement="right">
          {side !== null ? <Stack.Toolbar.Button icon="sidebar.right" accessibilityLabel={sideLabel(side)} selected={side} onPress={toggleSide} /> : null}
          <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="More">
            {items.map((item) => (
              <Stack.Toolbar.MenuAction key={item.id} icon={item.systemImage} onPress={() => choose(item.id, onAssistant)}>
                {item.title}
              </Stack.Toolbar.MenuAction>
            ))}
          </Stack.Toolbar.Menu>
        </Stack.Toolbar>
      ) : (
        <Stack.Toolbar placement="right">
          {side !== null ? (
            <Stack.Toolbar.View>
              <HeaderButton label={sideLabel(side)} icon={side ? PanelRightCloseIcon : PanelRightOpenIcon} onPress={toggleSide} />
            </Stack.Toolbar.View>
          ) : null}
          <Stack.Toolbar.View>
            <PullDown label="More" sections={sections} onSelect={(id) => choose(id, onAssistant)}>
              <View style={{ width: 36, height: 36, alignItems: "center", justifyContent: "center" }}>
                <Icon icon={MoreHorizontalIcon} tone="ink" size={20} />
              </View>
            </PullDown>
          </Stack.Toolbar.View>
        </Stack.Toolbar>
      )}
    </RailToolbar>
  );
}

function capsuleOptions(name: string, color: string, needs: number, shown: boolean) {
  return { title: name, headerShown: shown, headerTitle: () => <Capsule name={name} color={color} needs={needs} /> };
}

/** Grok-style: the bot's name in a capsule (orange with a count while something waits for the owner) and a ⋯ menu. */
export function OrchestratorHeader({
  name,
  color,
  needs,
  board,
  side = null,
  shown = true,
  onAssistant,
}: {
  name: string;
  color: string;
  needs: number;
  board: boolean;
  /** Whether the iPad's side panel is open; null where it doesn't fit. */
  side?: boolean | null;
  shown?: boolean;
  /** Opens the Orchestrator's own Chat. */
  onAssistant: () => Promise<void>;
}) {
  const options = useMemo(() => capsuleOptions(name, color, needs, shown), [name, color, needs, shown]);
  return (
    <>
      <Stack.Screen options={options} />
      {shown ? <MoreMenu name={name} board={board} side={side} onAssistant={onAssistant} /> : null}
    </>
  );
}
