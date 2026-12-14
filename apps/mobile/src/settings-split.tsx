import React, { useEffect } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { router } from "expo-router";
import { SettingsView } from "./app/(tabs)/(settings)/settings";
import { useTheme } from "./theme";
import { useSplitLayout } from "./split-context";
import { lineHeight, type } from "./design-tokens";
import { useTabBarInset } from "./tab-bar-inset";
import { narrowSettingsRoutes, selectedSettingsRow, wideSettingsRoutes, type SettingsStackRoute } from "./settings-split-routes";

const SIDEBAR_WIDTH = 320;

type StackState = { key: string; index: number; routeNames: string[]; routeKeySeq: number; routes: SettingsStackRoute[] };
type Props = {
  state: StackState;
  navigation: { reset(state: never): void };
  children: React.ReactNode;
};

/**
 * The Settings tab's Stack. A compact window (a phone, the iPhone Duo folded) keeps the one-column Stack. A wider one (an
 * iPad, the Duo unfolded) shows the list beside the Stack: a tap in the list replaces the page, and a page's own rows (a
 * computer, the speech model) still push inside it. The Stack stays mounted as the window crosses between the two.
 */
export function SettingsSplit({ state, navigation, children }: Props) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const wide = useSplitLayout().widthClass !== "compact";
  const next = wide ? wideSettingsRoutes(state.routes) : narrowSettingsRoutes(state.routes);
  const reset = (routes: SettingsStackRoute[]) => navigation.reset({ ...state, index: routes.length - 1, routes, stale: false } as never);
  useEffect(() => {
    if (next) reset(next);
  });
  const open = (page: string, params?: object) => {
    if (page === "routines") router.navigate("/routines");
    else reset([{ name: page, ...(params ? { params } : {}) }]);
  };
  return (
    <View style={{ flex: 1, flexDirection: "row", backgroundColor: colors.page }}>
      {wide ? (
        <View
          style={{
            width: SIDEBAR_WIDTH,
            paddingTop: insets.top,
            borderRightWidth: StyleSheet.hairlineWidth,
            borderRightColor: colors.line,
            backgroundColor: colors.page,
          }}
        >
          <SettingsSidebar selected={selectedSettingsRow(state.routes)} onOpen={open} />
        </View>
      ) : null}
      <View style={{ flex: 1, opacity: next ? 0 : 1 }}>{children}</View>
    </View>
  );
}

function SettingsSidebar({ selected, onOpen }: { selected?: string; onOpen: (page: string, params?: object) => void }) {
  const { colors } = useTheme();
  const tabBar = useTabBarInset();
  return (
    <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 20, paddingBottom: 32 + tabBar, gap: 16 }}>
      <Text accessibilityRole="header" style={{ color: colors.ink, fontSize: type.title3, lineHeight: lineHeight.title3, fontWeight: "600" }}>
        Settings
      </Text>
      <SettingsView selected={selected} onOpen={(page) => onOpen(page)} onOpenProject={(path, name) => onOpen("project-settings", { path, name })} />
    </ScrollView>
  );
}
