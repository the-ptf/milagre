import { toggleDictationShortcut } from "./dictation-shortcut";
import { sendStayShortcut } from "./send-stay-shortcut";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { openTab } from "./tab-navigation";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import Animated, { Easing, ReduceMotion, useAnimatedReaction, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { scheduleOnRN } from "react-native-worklets";
import { RightPanel, usePanelScreen, useRightPanelScreen } from "./side-panels";
import { useCardMargins } from "./split-context";
import { DockRoom, useFrame, useSideColumn } from "./safe-frame";
import { CARD_MARGIN, CHANGES_WIDTH, DOCK_GUTTER, PANEL_MIN_WIDTH, clampPanelWidth } from "./split-width";
import { setPanelWidth, usePanelWidth } from "./panel-width";
import type { KeybindingCommandId } from "@milagre/shared/keybindings";
import { chatShortcutIndex, useHardwareShortcuts } from "./hardware-keys";
import { rulesOf, useHostKeybindings } from "./keybindings-store";
import { requestNavigation } from "./navigation-commands";
import { useSession } from "./session";
import { duration, easing, radius } from "./design-tokens";
import { useTheme } from "./theme";
import * as Haptics from "expo-haptics";
import { ArrowHorizontalIcon } from "./icon-data";
import { Icon } from "./icons";

import { scaledTiming, useMotionScale } from "./motion";

/**
 * The app's frame: on an iPad the right panel (Changes, a PR, a simulator, designs) docks beside the screen, pushing it
 * over as desktop's panels do. Narrower, the screen has the whole window and the panel slides over it (side-panels.tsx).
 * Where the window's bars stand in a side column (the unfolded iPhone Duo), the screens keep spanning the window, so iOS
 * keeps their header buttons in that column: the panel lies over them and they keep its room clear instead.
 */
export function SplitShell({ children }: { children: React.ReactNode }) {
  const { colors } = useTheme();
  const room = useSharedValue(0);
  return (
    <View style={{ flex: 1, flexDirection: "row", overflow: "hidden", backgroundColor: colors.page }}>
      <View style={{ flex: 1 }}>
        <DockRoom value={room}>{children}</DockRoom>
      </View>
      <RightDock room={room} />
    </View>
  );
}

/** iOS's own sidebar timing: quick off the mark, settling gently. */
const SLIDE = { duration: duration.slow, easing: Easing.bezier(...easing.slide), reduceMotion: ReduceMotion.System };

function RightDock({ room }: { room: SharedValue<number> }) {
  const { colors } = useTheme();
  const window = useFrame();
  const over = useSideColumn();
  const card = useCardMargins();
  const scale = useMotionScale();
  const { screen, shown } = useRightPanelScreen();
  const [kept, setKept] = useState(screen);
  if (shown && screen && kept !== screen) setKept(screen);
  const [mounted, setMounted] = useState(shown);
  if (shown && !mounted) setMounted(true);
  const progress = useSharedValue(shown ? 1 : 0);
  useEffect(() => {
    progress.set(
      withTiming(shown ? 1 : 0, scaledTiming(SLIDE, scale), (finished) => {
        if (finished && !shown) scheduleOnRN(setMounted, false);
      }),
    );
  }, [shown, progress, scale]);
  // Keep both content trees at their committed width during a drag. Reflowing the transcript, native blur and panel
  // on every touch frame stalls the iPad; only the divider follows the finger, then the layout changes once on release.
  const target = clampPanelWidth(window.width, usePanelWidth());
  const max = clampPanelWidth(window.width, Infinity);
  const width = useSharedValue(target);
  const start = useSharedValue(target);
  const preview = useSharedValue(target);
  const dragging = useSharedValue(false);
  useEffect(() => {
    width.set(target);
    preview.set(target);
    dragging.set(false);
  }, [target, width, preview, dragging]);
  const detents = useMemo(() => [CHANGES_WIDTH, Math.round(window.width / 2)].filter((at) => at > PANEL_MIN_WIDTH && at < max), [window.width, max]);
  const resize = useMemo(() => resizeGesture(width, preview, start, dragging, max, detents), [width, preview, start, dragging, max, detents]);
  const side = window.right;
  const slot = useAnimatedStyle(() => ({ width: progress.get() * (DOCK_GUTTER + width.get() + CARD_MARGIN + side) }));
  useAnimatedReaction(
    () => (over ? progress.get() * (DOCK_GUTTER + width.get() + CARD_MARGIN + side) : 0),
    (next) => room.set(next),
    [over, side],
  );
  const sized = useAnimatedStyle(() => ({ width: width.get() }));
  const divider = useAnimatedStyle(() => ({ transform: [{ translateX: dragging.get() ? start.get() - preview.get() : 0 }] }));
  const standIn = useAnimatedStyle(() => ({ width: preview.get(), opacity: withTiming(dragging.get() ? 1 : 0, { duration: dragging.get() ? 100 : 200 }) }));
  const real = useAnimatedStyle(() => ({ opacity: withTiming(dragging.get() ? 0 : 1, { duration: dragging.get() ? 100 : 200 }) }));
  const grip = useAnimatedStyle(() => ({ transform: [{ scaleY: withTiming(dragging.get() ? 1.6 : 1, { duration: duration.base }) }] }));
  const held = useAnimatedStyle(() => ({ opacity: withTiming(dragging.get() ? 1 : 0, { duration: duration.base }) }));
  if (!mounted || !kept) return null;
  const step = (by: number) => setPanelWidth(clampPanelWidth(window.width, target + by));
  return (
    <Animated.View
      pointerEvents={shown ? "auto" : "none"}
      accessibilityElementsHidden={!shown}
      importantForAccessibility={shown ? "auto" : "no-hide-descendants"}
      style={[s.dockSlot, over && s.overScreens, slot]}
    >
      <Animated.View
        style={[
          s.card,
          {
            marginLeft: DOCK_GUTTER,
            marginTop: card.top,
            marginBottom: card.bottom,
            backgroundColor: colors.surface,
            borderColor: colors.line,
          },
          sized,
          real,
        ]}
      >
        {/* The card sits clear of the status bar already: what it holds lays out with no safe area of its own, but the home indicator's. */}
        <SafeAreaInsetsContext.Provider value={card.below}>
          <RightPanel screen={kept} card visible={shown} />
        </SafeAreaInsetsContext.Provider>
      </Animated.View>
      <Animated.View
        pointerEvents="none"
        style={[
          s.standIn,
          {
            right: CARD_MARGIN + side,
            top: card.top,
            bottom: card.bottom,
            backgroundColor: colors.surface,
            borderColor: "transparent",
            boxShadow: colors.shadowRaised,
          },
          standIn,
        ]}
      >
        <View style={[s.standInBadge, { backgroundColor: colors.page }]}>
          <Icon icon={ArrowHorizontalIcon} tone="ink3" size={20} />
        </View>
      </Animated.View>
      <GestureDetector gesture={resize}>
        <Animated.View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="Panel width"
          accessibilityHint="Drag sideways to resize the panel. Double tap puts it back."
          accessibilityValue={{ min: PANEL_MIN_WIDTH, max, now: target }}
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          onAccessibilityAction={({ nativeEvent }) => step(nativeEvent.actionName === "increment" ? 40 : -40)}
          hitSlop={{ left: 0, right: 12, top: 0, bottom: 0 }}
          style={[s.grabber, { top: card.top, bottom: card.bottom }, divider]}
        >
          <Animated.View style={[s.grip, { backgroundColor: colors.lineStrong }, grip]}>
            <Animated.View style={[StyleSheet.absoluteFill, { borderRadius: radius.full, backgroundColor: colors.ink2 }, held]} />
          </Animated.View>
        </Animated.View>
      </GestureDetector>
    </Animated.View>
  );
}

function resizeGesture(
  width: SharedValue<number>,
  preview: SharedValue<number>,
  start: SharedValue<number>,
  dragging: SharedValue<boolean>,
  max: number,
  detents: number[],
) {
  const drag = Gesture.Pan()
    .activeOffsetX([-4, 4])
    .onStart(() => {
      start.set(width.get());
      preview.set(width.get());
      dragging.set(true);
      scheduleOnRN(pickUp);
    })
    .onUpdate((event) => {
      const raw = Math.round(Math.min(max, Math.max(PANEL_MIN_WIDTH, start.get() - event.translationX)));
      const near = detents.find((at) => Math.abs(at - raw) <= SNAP);
      const next = near ?? raw;
      const holds = (at: number) => at === PANEL_MIN_WIDTH || at === max || detents.includes(at);
      if (next !== preview.get() && holds(next)) scheduleOnRN(tick);
      preview.set(next);
    })
    .onEnd(() => {
      width.set(preview.get());
      scheduleOnRN(setPanelWidth, preview.get());
    })
    .onFinalize(() => {
      dragging.set(false);
      preview.set(width.get());
    });
  const reset = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd(() => {
      scheduleOnRN(pickUp);
      scheduleOnRN(setPanelWidth, CHANGES_WIDTH);
    });
  return Gesture.Race(drag, reset);
}

const SNAP = 16;
function tick() {
  void Haptics.selectionAsync();
}
function pickUp() {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
}

/** The connected Mac's keybindings on an iPad's keyboard; renders nothing. Mount it once, inside the split and panel providers. */
export function HardwareShortcuts() {
  const panels = usePanelScreen();
  const keybindings = useHostKeybindings(useSession().client);
  const onShortcut = useCallback(
    (command: KeybindingCommandId) => {
      if (command === "dictation.toggle") {
        toggleDictationShortcut();
        return;
      }
      if (command === "chat.sendStay") {
        sendStayShortcut();
        return;
      }
      if (command === "settings.open") {
        openTab("/settings");
        return;
      }
      if (command === "changes.toggle") {
        if (panels.right) panels.closeRight();
        else if (panels.worktreeId !== undefined) panels.show("right");
        return;
      }
      if (command === "sidebar.toggle") {
        openTab("/projects");
        return;
      }
      const index = chatShortcutIndex(command);
      const newChat = command === "chat.new" || command === "worktree.new";
      const search = command === "commandPalette.toggle" || command === "messages.search";
      if (!newChat && !search && index === null) return;
      if (search) {
        openTab("/search");
        return;
      }
      requestNavigation(newChat ? { kind: "new" } : { kind: "chat", index: index ?? 0 });
      openTab("/projects");
    },
    [panels],
  );
  useHardwareShortcuts(rulesOf(keybindings), onShortcut);
  return null;
}

const CARD_CORNERS = { borderRadius: radius.sheet, borderCurve: "continuous" } as const;

const s = StyleSheet.create({
  dockSlot: { zIndex: 1 },
  overScreens: { position: "absolute", top: 0, right: 0, bottom: 0 },
  grabber: { position: "absolute", left: 0, width: DOCK_GUTTER, alignItems: "center", justifyContent: "center" },
  standIn: {
    position: "absolute",
    ...CARD_CORNERS,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  standInBadge: { width: 56, height: 56, borderRadius: radius.full, alignItems: "center", justifyContent: "center" },
  grip: { width: 4, height: 44, borderRadius: radius.full },
  card: {
    flex: 1,
    ...CARD_CORNERS,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
});
