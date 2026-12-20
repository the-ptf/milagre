import { createContext, use, useEffect, useState } from "react";
import { Image, Keyboard, Pressable, View, type ImageSourcePropType } from "react-native";
import { Tabs, type BottomTabBarProps } from "expo-router/js-tabs";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { radius, space } from "./design-tokens";
import { GlassSurface } from "./primitives/glass-surface";
import { tap } from "./primitives/tap";
import { TabBarInset } from "./tab-bar-inset";
import { useTheme, type Palette } from "./theme";

export type FloatingTab = {
  name: string;
  label: string;
  icon: ImageSourcePropType;
  shown: boolean;
  badge: "unread" | "update" | null;
};

const SEARCH = "(search)";
const BAR = 60;
const BUTTON = 48;
const ICON = 24;
const DOT = 8;

const TabList = createContext<readonly FloatingTab[]>([]);
const BarWidth = createContext<number | undefined>(undefined);
const renderTabBar = (props: BottomTabBarProps) => <FloatingTabBar {...props} />;

/**
 * A floating capsule of tabs and a Search circle at the bottom, as on the iPhone. Android shows it in place of Material's
 * bottom navigation, and the iPad in place of UIKit's tab bar, which iPadOS floats at the top of the window over the
 * headers. Every tab stays a route of the navigator and only its button hides, so a tab showing up later never moves the
 * selection.
 */
export function FloatingTabs({ tabs, maxWidth }: { tabs: readonly FloatingTab[]; maxWidth?: number }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <TabList value={tabs}>
      <BarWidth value={maxWidth}>
        <TabBarInset value={BAR + space.md * 2 + insets.bottom}>
          <Tabs tabBar={renderTabBar} screenOptions={{ headerShown: false, animation: "none", sceneStyle: { backgroundColor: colors.page } }}>
            {tabs.map((tab) => (
              <Tabs.Screen key={tab.name} name={tab.name} options={{ title: tab.label }} />
            ))}
          </Tabs>
        </TabBarInset>
      </BarWidth>
    </TabList>
  );
}

function useKeyboardShown() {
  const [shown, setShown] = useState(Keyboard.isVisible());
  useEffect(() => {
    const subscriptions = [Keyboard.addListener("keyboardDidShow", () => setShown(true)), Keyboard.addListener("keyboardDidHide", () => setShown(false))];
    return () => subscriptions.forEach((subscription) => subscription.remove());
  }, []);
  return shown;
}

function FloatingTabBar({ state, emitter, navigateToTab, insets }: BottomTabBarProps) {
  const tabs = use(TabList);
  const maxWidth = use(BarWidth);
  const { colors } = useTheme();
  const keyboard = useKeyboardShown();
  if (keyboard) return null;
  const focused = state.routes[state.index]?.name;
  const press = (name: string) => {
    const route = state.routes.find((candidate) => candidate.name === name);
    if (!route) return;
    tap();
    const event = emitter.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
    if (route.name !== focused && !event.defaultPrevented) navigateToTab(route.key);
  };
  const button = (tab: FloatingTab) => <TabButton key={tab.name} tab={tab} selected={tab.name === focused} colors={colors} onPress={() => press(tab.name)} />;
  const search = tabs.find((tab) => tab.name === SEARCH);
  return (
    <View
      role="tablist"
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        flexDirection: "row",
        justifyContent: "center",
        paddingHorizontal: space.gutter,
        paddingTop: space.md,
        paddingBottom: insets.bottom + space.md,
      }}
    >
      <View pointerEvents="box-none" style={{ flex: 1, maxWidth, flexDirection: "row", gap: space.xl }}>
        <View style={{ flex: 1, height: BAR, flexDirection: "row", alignItems: "center", gap: space.xs, padding: (BAR - BUTTON) / 2 }}>
          <GlassSurface />
          {tabs.filter((tab) => tab.shown && tab.name !== SEARCH).map(button)}
        </View>
        {search && (
          <View style={{ width: BAR, height: BAR, alignItems: "center", justifyContent: "center" }}>
            <GlassSurface />
            {button(search)}
          </View>
        )}
      </View>
    </View>
  );
}

function TabButton({ tab, selected, colors, onPress }: { tab: FloatingTab; selected: boolean; colors: Palette; onPress: () => void }) {
  return (
    <Pressable
      role="tab"
      accessibilityLabel={tab.badge ? `${tab.label}, ${tab.badge === "update" ? "update available" : "unread"}` : tab.label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: tab.name === SEARCH ? undefined : 1,
        width: tab.name === SEARCH ? BUTTON : undefined,
        height: BUTTON,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: radius.full,
        borderCurve: "continuous",
        backgroundColor: selected && tab.name !== SEARCH ? colors.hover2 : pressed ? colors.hover : undefined,
      })}
    >
      <Image source={tab.icon} style={{ width: ICON, height: ICON, tintColor: selected ? colors.ink : colors.ink2 }} />
      {tab.badge && (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: (BUTTON - ICON) / 2 - DOT / 4,
            left: "50%",
            marginLeft: ICON / 2 - DOT / 2,
            width: DOT,
            height: DOT,
            borderRadius: radius.full,
            backgroundColor: tab.badge === "update" ? colors.green : colors.accent,
          }}
        />
      )}
    </Pressable>
  );
}
