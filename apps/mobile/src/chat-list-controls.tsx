import { useCallback, useRef } from "react";
import { Platform, Pressable, StyleSheet, useWindowDimensions, View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import Animated, { Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { Host } from "@expo/ui";
import { Image as IOSImage } from "@expo/ui/swift-ui";
import { GlassSurface } from "./primitives/glass-surface";
import { BubbleChatIcon, GitPullRequestIcon, PencilEdit02Icon, RepeatIcon, Settings01Icon } from "./icon-data";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useKeyboardState } from "react-native-keyboard-controller";
import { EdgeFade } from "./bottom-fade";
import { Icon, type IconData } from "./icons";
import { scaledTiming, useMotionScale } from "./motion";
import { GlassIconButton } from "./ui";
import { tap } from "./primitives/tap";
import { duration, easing, radius } from "./design-tokens";
import { useTheme } from "./theme";
import { chatMarkTone } from "@milagre/shared/chats";
import { UpdateSettingsBadge } from "./update-sheet";

const CONTROLS_HEIGHT = 50;
const TAB_WIDTH = 56;
const FADE_EXTRA = 28;
/** The list's last row stops this far above the keyboard, like the Chat composer. */
const KEYBOARD_GAP = 8;

/** The room the list keeps under its last row: the controls, and the keyboard with them while it is up. */
export function useControlsBottomInset() {
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardState((state) => (state.isVisible ? state.height : 0));
  const bottom = Math.max(insets.bottom, 12);
  return CONTROLS_HEIGHT + 36 + (keyboard ? keyboard + KEYBOARD_GAP : bottom);
}

/**
 * Hides the controls when the list scrolls down and brings them back on a scroll up, at the top or bottom, or on
 * `reveal()`. Only the controls' position animates: UIKit drops Liquid Glass for good when an ancestor's alpha animates.
 */
export function useControlsVisibility() {
  const hidden = useSharedValue(0);
  const scale = useMotionScale();
  const state = useRef({ y: 0, hidden: false });
  const move = useCallback(
    (next: boolean) => {
      if (state.current.hidden === next) return;
      state.current.hidden = next;
      hidden.set(
        withTiming(next ? 1 : 0, scaledTiming({ duration: duration.base, easing: Easing.bezier(...easing.enter), reduceMotion: ReduceMotion.System }, scale)),
      );
    },
    [hidden, scale],
  );
  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
      const y = contentOffset.y;
      const delta = y - state.current.y;
      state.current.y = y;
      const atTop = y <= 8;
      const atBottom = y + layoutMeasurement.height >= contentSize.height - 8;
      if (atTop || atBottom || delta < -4) move(false);
      else if (delta > 4) move(true);
    },
    [move],
  );
  return { hidden, onScroll, reveal: () => move(false) };
}

export type ChatListPage = "routines" | "pull-requests" | "settings";

type Tab = { id: "chats" | ChatListPage; label: string; systemImage: string; icon: IconData; dot?: "unread" | "update" };

function TabGlyph({ systemImage, icon, selected }: { systemImage: string; icon: IconData; selected: boolean }) {
  const { colors } = useTheme();
  if (Platform.OS !== "ios") return <Icon icon={icon} tone={selected ? "ink" : "ink3"} size={20} />;
  return (
    <Host matchContents pointerEvents="none">
      <IOSImage systemName={systemImage as never} size={20} color={selected ? colors.ink : colors.ink3} />
    </Host>
  );
}

function TabButton({ tab, selected, onPress }: { tab: Tab; selected: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={tab.dot === "unread" ? `${tab.label}, unread Runs` : tab.label}
      accessibilityState={{ selected }}
      onPress={() => {
        tap();
        onPress();
      }}
      style={({ pressed }) => [s.tab, (selected || pressed) && { backgroundColor: colors.hover }]}
    >
      <TabGlyph systemImage={tab.systemImage} icon={tab.icon} selected={selected} />
      {tab.dot === "unread" && <View pointerEvents="none" style={[s.dot, { backgroundColor: colors[chatMarkTone("unread")] }]} />}
      {tab.dot === "update" && <UpdateSettingsBadge />}
    </Pressable>
  );
}

/**
 * The bar floating over the Chats list's bottom: Chats, Routines, Pull requests and Settings in one glass capsule, and
 * New Chat beside it. Routines and Pull requests show only when the computer offers them.
 */
export function ChatListControls({
  hidden,
  routines,
  pullRequests,
  onOpen,
  onNewChat,
}: {
  hidden: ReturnType<typeof useControlsVisibility>["hidden"];
  routines: { unread: boolean } | null;
  pullRequests: boolean;
  onOpen: (page: ChatListPage) => void;
  onNewChat: () => void;
}) {
  const insets = useSafeAreaInsets();
  const bottom = Math.max(insets.bottom, 12);
  const window = useWindowDimensions();
  const travel = CONTROLS_HEIGHT + bottom + 16;
  const slide = useAnimatedStyle(() => ({ transform: [{ translateY: hidden.get() * travel }] }));
  const fade = useAnimatedStyle(() => ({ opacity: 1 - hidden.get() }));
  const tabs: Tab[] = [
    { id: "chats", label: "Chats", systemImage: "bubble.left.and.bubble.right", icon: BubbleChatIcon },
    ...(routines ? [{ id: "routines", label: "Routines", systemImage: "repeat", icon: RepeatIcon, dot: routines.unread ? "unread" : undefined } as const] : []),
    ...(pullRequests ? [{ id: "pull-requests", label: "Pull requests", systemImage: "arrow.triangle.pull", icon: GitPullRequestIcon } as const] : []),
    { id: "settings", label: "Settings", systemImage: "gearshape", icon: Settings01Icon, dot: "update" },
  ];
  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {/* The fade keeps the window's width and this box clips it to the list's, so an iPad sidebar sliding open or shut
          never resizes (and redraws) its blur (bottom-fade.tsx). */}
      <Animated.View
        pointerEvents="none"
        style={[{ position: "absolute", left: 0, right: 0, bottom: 0, height: CONTROLS_HEIGHT + bottom + FADE_EXTRA, overflow: "hidden" }, fade]}
      >
        <EdgeFade edge="bottom" height={CONTROLS_HEIGHT + bottom + FADE_EXTRA} width={window.width} />
      </Animated.View>
      <Animated.View pointerEvents="box-none" style={[s.row, { paddingBottom: bottom }, slide]}>
        <View accessibilityRole="tablist" style={s.tabs}>
          <GlassSurface />
          {tabs.map((tab) => (
            <TabButton key={tab.id} tab={tab} selected={tab.id === "chats"} onPress={() => tab.id !== "chats" && onOpen(tab.id)} />
          ))}
        </View>
        <View style={s.circle}>
          <GlassIconButton label="New Chat" systemImage="square.and.pencil" icon={PencilEdit02Icon} onPress={onNewChat} />
        </View>
      </Animated.View>
    </View>
  );
}

const s = StyleSheet.create({
  row: { position: "absolute", left: 0, right: 0, bottom: 0, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 12 },
  tabs: { height: CONTROLS_HEIGHT, flexDirection: "row", alignItems: "center", padding: 4, borderRadius: radius.full, borderCurve: "continuous" },
  tab: {
    width: TAB_WIDTH,
    height: CONTROLS_HEIGHT - 8,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.full,
    borderCurve: "continuous",
  },
  dot: { position: "absolute", right: 12, top: 6, width: 8, height: 8, borderRadius: radius.full },
  circle: { width: CONTROLS_HEIGHT, height: CONTROLS_HEIGHT, alignItems: "center", justifyContent: "center" },
});
