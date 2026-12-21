import { Stack } from "expo-router";
import { Platform } from "react-native";
import type { IconData } from "./icons";
import { HeaderButton } from "./ui";

/** A page's one button at the end of its header: a native bar item on iOS, drawn by Milagre on Android. */
export function ToolbarAction({
  label,
  symbol,
  icon,
  onPress,
}: {
  label: string;
  symbol: "plus" | "ellipsis" | "play.fill";
  icon: IconData;
  /** Without it the button shows disabled. */
  onPress?: () => void;
}) {
  return (
    <Stack.Toolbar placement="right">
      {Platform.OS === "ios" ? (
        <Stack.Toolbar.Button icon={symbol} accessibilityLabel={label} disabled={!onPress} onPress={() => onPress?.()} />
      ) : (
        <Stack.Toolbar.View>
          <HeaderButton label={label} icon={icon} onPress={onPress} />
        </Stack.Toolbar.View>
      )}
    </Stack.Toolbar>
  );
}
