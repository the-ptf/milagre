import type { ReactElement, ReactNode } from "react";
import { Platform, View } from "react-native";
import { useHeaderHeight } from "expo-router/react-navigation";
import { paneScreenLayout } from "./beside-session";
import { OwnHeader } from "./primitives/sheet";
import { SideInsets } from "./safe-frame";
import { AndroidSheetFrame } from "./android-sheet-frame";

const FULL_SCREEN = new Set(["viewer", "diagram-sheet", "simulator-sheet", "terminal-sheet", "artifact-sheet"]);
const PADS_ITSELF = new Set(["viewer", "diagram-sheet", "simulator-sheet"]);

type Props = {
  route: { name: string };
  options: { presentation?: string; sheetAllowedDetents?: unknown; sheetGrabberVisible?: boolean; headerShown?: boolean; headerTransparent?: unknown };
  children: ReactElement;
};

function BelowHeader({ fit, children }: { fit: boolean; children: ReactNode }) {
  return <View style={{ flex: fit ? undefined : 1, paddingTop: useHeaderHeight() }}>{children}</View>;
}

/** Every screen of the window's Stack: its pane session, kept out of the side column unless it pads itself. */
export function rootScreenLayout({ route, options, children }: Props) {
  const screen = paneScreenLayout({ route, options, children });
  if (options.presentation === "formSheet" && Platform.OS === "android")
    return (
      <AndroidSheetFrame grabber={options.sheetGrabberVisible === true} fit={options.sheetAllowedDetents === "fitToContents"}>
        {screen}
      </AndroidSheetFrame>
    );
  if (options.presentation === "formSheet")
    return (
      <View style={options.sheetAllowedDetents === "fitToContents" ? undefined : { flex: 1 }}>
        <OwnHeader value={options.headerShown === true}>
          {options.headerShown === true && options.headerTransparent === true ? (
            <BelowHeader fit={options.sheetAllowedDetents === "fitToContents"}>{screen}</BelowHeader>
          ) : (
            screen
          )}
        </OwnHeader>
      </View>
    );
  if (FULL_SCREEN.has(route.name)) return PADS_ITSELF.has(route.name) ? screen : <SideInsets>{screen}</SideInsets>;
  return route.name === "(tabs)" ? screen : <SideInsets>{screen}</SideInsets>;
}

/** A tab's screens: their content keeps out of the side column the tab bar and header stand in. */
export function tabScreenLayout({ children }: { children: ReactElement }) {
  return <SideInsets>{children}</SideInsets>;
}
