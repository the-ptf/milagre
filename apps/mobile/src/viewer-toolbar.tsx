import { use, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Cancel01Icon, Comment01Icon, DashboardSquare01Icon, PlayIcon } from "./icon-data";
import { GlassSurface } from "./primitives/glass-surface";
import { HeaderAction, HeaderActionAxis, HeaderActionGroup } from "./primitives/header-action-group";
import { useTheme } from "./theme";
import { lineHeight, radius, space, type } from "./design-tokens";
import { CircleButton, tap } from "./ui";
import { pressStyle } from "./primitives/press-style";

/**
 * The floating capsule under a Designs or Artifact viewer: Paradise's grid, then what you do to the design, Try (only
 * when it runs) and Comment.
 */
export function ViewerToolbar({ grid, onTry, onComment }: { grid?: { label: string; onPress: () => void }; onTry?: () => void; onComment: () => void }) {
  return (
    <HeaderActionGroup>
      {grid && <HeaderAction label={grid.label} icon={DashboardSquare01Icon} onPress={grid.onPress} />}
      {grid && <Divider />}
      {onTry && <HeaderAction label="Try the design" icon={PlayIcon} onPress={onTry} />}
      <HeaderAction label="Comment" icon={Comment01Icon} onPress={onComment} />
    </HeaderActionGroup>
  );
}

function Divider() {
  const { colors } = useTheme();
  const across = use(HeaderActionAxis) === "row";
  return (
    <View
      style={{
        width: across ? StyleSheet.hairlineWidth : 24,
        height: across ? 24 : StyleSheet.hairlineWidth,
        marginHorizontal: across ? space.xxs : 0,
        marginVertical: across ? 0 : space.xxs,
        backgroundColor: colors.lineStrong,
      }}
    />
  );
}

/** While a design runs: says so, with Stop going back to looking at it. */
export function TryStatus({ onStop }: { onStop: () => void }) {
  const { colors } = useTheme();
  return (
    <View
      accessibilityRole="toolbar"
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: space.sm,
        height: 48,
        paddingLeft: space.lg,
        paddingRight: space.xs,
        borderRadius: radius.full,
        borderCurve: "continuous",
      }}
    >
      <GlassSurface />
      <View style={{ width: 8, height: 8, borderRadius: radius.full, backgroundColor: colors.accent }} />
      <Text style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "600" }}>Trying the design</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Stop trying the design"
        onPress={() => {
          tap();
          onStop();
        }}
        style={({ pressed }) => ({
          height: 36,
          justifyContent: "center",
          paddingHorizontal: space.lg,
          borderRadius: radius.full,
          backgroundColor: colors.ink,
          ...pressStyle({ pressed, filled: true }),
        })}
      >
        <Text style={{ color: colors.onInk, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "600" }}>Stop</Text>
      </Pressable>
    </View>
  );
}

/**
 * Where a Designs or Artifact viewer's buttons go: Close and ⋯ in its header, the toolbar floating at the foot. `docked`
 * is set in the panel beside the Chat (an iPad), whose own button closes it.
 */
export function useViewerChrome({ docked, close, tools, more }: { docked: boolean; close: () => void; tools: ReactNode; more: ReactNode }) {
  return {
    leading: docked ? undefined : <CircleButton label="Close artifact" icon={Cancel01Icon} onPress={close} />,
    trailing: more || undefined,
    bar: tools,
  };
}
