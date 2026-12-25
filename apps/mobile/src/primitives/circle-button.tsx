import { Pressable, View } from "react-native";
import { over } from "@milagre/shared/themes";
import { hitSlopFor, radius } from "../design-tokens";
import { useTheme } from "../theme";
import { Icon, type IconData } from "../icons";
import { tap } from "./tap";
import { useHover } from "./hover";
import { pressStyle } from "./press-style";

export function CircleButton({
  label,
  icon,
  onPress,
  onLongPress,
  filled = false,
  selected,
  asTrigger = false,
  disabled = false,
}: {
  label: string;
  icon: IconData;
  onPress?: () => void;
  onLongPress?: () => void;
  filled?: boolean;
  selected?: boolean;
  asTrigger?: boolean;
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  const { hovered, ...pointer } = useHover();
  const off = disabled || (!onPress && !asTrigger);
  const face = (
    <View
      style={{
        width: 40,
        height: 40,
        borderRadius: radius.full,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: filled ? colors.ink : selected ? colors.hover2 : hovered && !off ? over(colors.hover, colors.surface) : colors.surface,
        borderWidth: filled ? 0 : 1,
        borderColor: colors.lineStrong,
      }}
    >
      <Icon icon={icon} size={20} tone={filled ? "onInk" : "ink"} />
    </View>
  );
  if (asTrigger && !onPress)
    return (
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled }}
        style={disabled ? pressStyle({ pressed: false, disabled }) : undefined}
      >
        {face}
      </View>
    );
  return (
    <Pressable
      {...pointer}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: off, selected }}
      hitSlop={hitSlopFor(40)}
      disabled={off}
      onLongPress={onLongPress}
      onPress={() => {
        tap();
        onPress?.();
      }}
      style={({ pressed }) => pressStyle({ pressed, disabled: off, filled })}
    >
      {face}
    </Pressable>
  );
}
