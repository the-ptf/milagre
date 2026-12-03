import { useCallback, useMemo, useRef, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import Swipeable, { type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import { ReduceMotion } from "react-native-reanimated";
import { Archive02Icon, StopIcon } from "@hugeicons/core-free-icons";
import { type } from "./design-tokens";
import { Icon } from "./icons";
import { useReducedMotion } from "./motion";
import { useTheme } from "./theme";
import { pressStyle } from "./ui";

let revealed: SwipeableMethods | null = null;

/** An Agents pill row on phone and iPad: swiping left reveals Stop for what is live, Archive for a finished subagent. */
export function AgentSwipeRow({
  action,
  title,
  onAction,
  children,
}: {
  action: "stop" | "archive" | null;
  title: string;
  onAction: () => void;
  children: ReactNode;
}) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const swipeable = useRef<SwipeableMethods>(null);
  const run = useCallback(() => {
    if (revealed === swipeable.current) revealed = null;
    swipeable.current?.close();
    onAction();
  }, [onAction]);
  const renderRight = useCallback(() => {
    const stop = action === "stop";
    const fill = stop ? colors.red : colors.orange;
    const ink = stop ? colors.onRed : colors.onOrange;
    return (
      <Pressable
        onPress={run}
        accessibilityRole="button"
        accessibilityLabel={`${stop ? "Stop" : "Archive"} ${title}`}
        style={({ pressed }) => [{ width: 84, alignItems: "center", justifyContent: "center", gap: 4, backgroundColor: fill }, pressStyle({ pressed })]}
      >
        <Icon icon={stop ? StopIcon : Archive02Icon} color={ink} size={20} />
        <Text style={{ color: ink, fontSize: type.caption1, fontWeight: "600" }}>{stop ? "Stop" : "Archive"}</Text>
      </Pressable>
    );
  }, [action, colors, run, title]);
  const animationOptions = useMemo(() => ({ reduceMotion: reduced ? ReduceMotion.Always : ReduceMotion.System }), [reduced]);
  const childrenContainerStyle = useMemo(() => ({ backgroundColor: colors.surface }), [colors.surface]);
  const onOpen = useCallback(() => {
    if (revealed && revealed !== swipeable.current) revealed.close();
    revealed = swipeable.current;
  }, []);
  if (!action) return <View>{children}</View>;
  return (
    <Swipeable
      ref={swipeable}
      animationOptions={animationOptions}
      rightThreshold={48}
      overshootRight={false}
      childrenContainerStyle={childrenContainerStyle}
      renderRightActions={renderRight}
      onSwipeableOpen={onOpen}
    >
      {children}
    </Swipeable>
  );
}
