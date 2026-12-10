import { createContext, use, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { GlassSurface } from "./glass-surface";
import { radius } from "../design-tokens";
import { Icon, type IconData } from "../icons";
import { useTheme } from "../theme";
import { tap } from "./tap";
import { DISABLED_OPACITY } from "./press-style";

/** Which way the header's actions line up: across a header, or down a side rail. */
export const HeaderActionAxis = createContext<"row" | "column">("row");

/** One glass surface for the Chat's Browser, PR and menu, in native and split headers and on a side rail. */
export function HeaderActionGroup({ children }: { children: ReactNode }) {
  return (
    <View style={{ flexDirection: use(HeaderActionAxis), alignItems: "center", borderRadius: radius.full, borderCurve: "continuous" }}>
      <GlassSurface />
      {children}
    </View>
  );
}

export function HeaderAction({
  label,
  icon,
  iconSize = 20,
  onPress,
  disabled,
}: {
  label: string;
  icon: IconData;
  iconSize?: number;
  onPress?: () => void;
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  const style = { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: radius.full, borderCurve: "continuous" } as const;
  const content = <Icon icon={icon} size={iconSize} tone="ink" />;
  if (disabled)
    return (
      <View
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: true }}
        style={[style, { opacity: DISABLED_OPACITY.control }]}
      >
        {content}
      </View>
    );
  if (!onPress) return <View style={style}>{content}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => {
        tap();
        onPress();
      }}
      style={({ pressed }) => [style, pressed && { backgroundColor: colors.hover }]}
    >
      {content}
    </Pressable>
  );
}
