import { useCallback, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import Swipeable, { type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import { AlarmClockIcon, Archive02Icon, CircleIcon, Tick02Icon, Undo02Icon } from "./icon-data";
import { Icon, type IconData } from "./icons";
import { type } from "./design-tokens";
import { useTheme } from "./theme";
import { ReduceMotion } from "react-native-reanimated";
import { useReducedMotion } from "./motion";
import { PullDown, type MenuSection } from "./ui";
import { useSnoozePresets } from "./snooze-setting";
import { snoozeChoicesMenu } from "./snooze-actions";

const ACTION_WIDTH = 96;
const ANDROID = Platform.OS === "android";
const SNOOZE_MENU_STYLE = ANDROID ? { flexDirection: "row" as const, width: ACTION_WIDTH } : { flexDirection: "row" as const };

type SwipeAction = "done" | "archive" | "reopen" | "wake" | "snooze-for" | "read" | "unread";

let revealed: SwipeableMethods | null = null;
export function hideRevealed() {
  revealed?.close();
  revealed = null;
}

/** The native menu behind the Snooze action. It mounts when a swipe starts: a list has one of these under every row. */
function SnoozeMenu({
  ref,
  sections,
  onSelect,
  children,
}: {
  ref: Ref<{ reveal: () => void }>;
  sections: MenuSection[];
  onSelect: (choice: string) => void;
  children: ReactNode;
}) {
  const [revealed, setRevealed] = useState(false);
  useImperativeHandle(ref, () => ({ reveal: () => setRevealed(true) }), []);
  return (
    <View style={{ flexDirection: "row", width: ACTION_WIDTH }}>
      {revealed ? (
        <PullDown label="Snooze" style={SNOOZE_MENU_STYLE} fill={ANDROID} sections={sections} onSelect={onSelect}>
          {children}
        </PullDown>
      ) : (
        children
      )}
    </View>
  );
}

/**
 * A released swipe commits one action: left marks the Chat Done, right marks it read or unread.
 * Where the Chat's computer keeps Done, the left swipe reveals Snooze beside Done instead: a tap on Done settles it, a tap
 * on Snooze opens the Snooze options (or snoozes for the Settings › Chat default when there are none). A Done Chat swipes right
 * to reopen and has nothing on the left; a snoozed Chat swipes right to wake, the same way. A Mac too old to keep Done (`doneable` false) archives on the left swipe, as
 * before Done. The row's ⋯ menu stays the accessible alternative.
 *
 * Every prop handed to the Swipeable keeps its identity across renders: a changed callback, style or option rebuilds the
 * row's native gestures, and the list re-renders all its rows whenever the selected Chat changes, which made a tap slow.
 */
export function ChatSwipeRow({
  children,
  unread,
  done = false,
  snoozed = false,
  doneable = true,
  disabled,
  background,
  onAction,
}: {
  children: ReactNode;
  unread: boolean;
  done?: boolean;
  snoozed?: boolean;
  doneable?: boolean;
  disabled: boolean;
  background: string;
  onAction: (action: string) => Promise<void>;
}) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const swipeable = useRef<SwipeableMethods>(null);
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const idle = !disabled && !busy;
  const enabled = idle;
  const latest = useRef({
    disabled,
    onAction,
    left: (done ? "reopen" : snoozed ? "wake" : unread ? "read" : "unread") as SwipeAction,
    right: (doneable ? "done" : "archive") as SwipeAction,
  });
  latest.current = {
    disabled,
    onAction,
    left: done ? "reopen" : snoozed ? "wake" : unread ? "read" : "unread",
    right: doneable ? "done" : "archive",
  };
  const commit = useCallback((direction: "left" | "right", choice?: string) => {
    if (revealed === swipeable.current) revealed = null;
    swipeable.current?.close();
    const { disabled: off, onAction: run, left, right } = latest.current;
    if (off || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    void run(choice ?? (direction === "left" ? right : left)).finally(() => {
      inFlight.current = false;
      setBusy(false);
    });
  }, []);
  const action = (label: string, icon: IconData, solid = false, onPress?: () => void, tint?: string, fill = false) => (
    <Pressable
      disabled={!onPress}
      onPress={onPress}
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: ACTION_WIDTH,
        minHeight: 44,
        flex: fill ? 1 : undefined,
        alignItems: "center",
        justifyContent: "center",
        gap: 4,
        backgroundColor: tint ?? (solid ? colors.green : colors.accentTint),
      }}
    >
      <Icon icon={icon} tone={solid ? "onAccent" : "accentInk"} size={20} />
      <Text style={{ color: solid ? colors.onAccent : colors.accentInk, fontSize: type.caption1, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
  const leftLabel = done ? "Reopen" : snoozed ? "Wake" : unread ? "Mark as read" : "Mark as unread";
  const renderLeft = useCallback(
    () => action(leftLabel, done ? Undo02Icon : snoozed ? AlarmClockIcon : unread ? Tick02Icon : CircleIcon),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `action` only reads the theme's colors.
    [leftLabel, done, snoozed, unread, colors],
  );
  const [presets] = useSnoozePresets();
  const snoozeMenu = useMemo(() => snoozeChoicesMenu(presets), [presets]);
  const twoActions = doneable;
  const menu = useRef<{ reveal: () => void }>(null);
  const onDrag = useCallback(() => menu.current?.reveal(), []);
  const reveals = useRef(twoActions);
  reveals.current = twoActions;
  const renderRight = useCallback(
    () => {
      if (twoActions)
        return (
          <View style={{ flexDirection: "row" }}>
            {snoozeMenu.length ? (
              <SnoozeMenu ref={menu} sections={snoozeMenu} onSelect={(choice) => commit("left", choice)}>
                {action("Snooze", AlarmClockIcon, true, undefined, colors.orange, true)}
              </SnoozeMenu>
            ) : (
              action("Snooze", AlarmClockIcon, true, () => commit("left", "snooze-for"), colors.orange)
            )}
            {action("Done", Tick02Icon, true, () => commit("left", "done"))}
          </View>
        );
      return action("Archive", Archive02Icon, false);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `action` only reads the theme's colors.
    [twoActions, colors, commit, snoozeMenu],
  );
  const animationOptions = useMemo(() => ({ reduceMotion: reduced ? ReduceMotion.Always : ReduceMotion.System }), [reduced]);
  const childrenContainerStyle = useMemo(() => ({ backgroundColor: background }), [background]);
  const onOpen = useCallback(
    (direction: "left" | "right") => {
      if (direction === "left" && reveals.current) {
        if (revealed !== swipeable.current) hideRevealed();
        revealed = swipeable.current;
        return;
      }
      commit(direction);
    },
    [commit],
  );
  return (
    <Swipeable
      ref={swipeable}
      enabled={enabled}
      animationOptions={animationOptions}
      leftThreshold={72}
      rightThreshold={72}
      overshootLeft={false}
      overshootRight={false}
      childrenContainerStyle={childrenContainerStyle}
      renderLeftActions={renderLeft}
      renderRightActions={done || snoozed ? undefined : renderRight}
      onSwipeableOpenStartDrag={onDrag}
      onSwipeableOpen={onOpen}
    >
      {children}
    </Swipeable>
  );
}
