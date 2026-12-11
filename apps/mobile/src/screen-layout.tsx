import type { ReactElement, ReactNode } from "react";
import { Platform, View } from "react-native";
import { useHeaderHeight } from "expo-router/react-navigation";
import { paneScreenLayout } from "./beside-session";
import { OwnHeader } from "./primitives/sheet";
import { RailHost, RailScreen } from "./side-rail";
import { AndroidSheetFrame } from "./android-sheet-frame";

const FULL_SCREEN = new Set(["viewer", "diagram-sheet", "simulator-sheet", "terminal-sheet", "artifact-sheet"]);
const PADS_ITSELF = new Set(["viewer", "diagram-sheet", "simulator-sheet"]);
const OWN_HEADER = new Set(["index", "chat"]);

type Props = {
  route: { name: string };
  navigation: { goBack: () => void };
  options: { presentation?: string; sheetAllowedDetents?: unknown; sheetGrabberVisible?: boolean; headerShown?: boolean; headerTransparent?: unknown };
  children: ReactElement;
};

function BelowHeader({ fit, children }: { fit: boolean; children: ReactNode }) {
  return <View style={{ flex: fit ? undefined : 1, paddingTop: useHeaderHeight() }}>{children}</View>;
}

/** Every screen of the window's Stack: its rail (a sheet's, a full-screen page's, or the window's), then its pane session. */
export function rootScreenLayout({ route, navigation, options, children }: Props) {
  const screen = paneScreenLayout({ route, options, children });
  if (options.presentation === "formSheet" && Platform.OS === "android")
    return (
      <RailHost kind="sheet" fit={options.sheetAllowedDetents === "fitToContents"}>
        <AndroidSheetFrame grabber={options.sheetGrabberVisible === true} fit={options.sheetAllowedDetents === "fitToContents"}>
          {screen}
        </AndroidSheetFrame>
      </RailHost>
    );
  if (options.presentation === "formSheet")
    return (
      <RailHost kind="sheet" fit={options.sheetAllowedDetents === "fitToContents"}>
        <OwnHeader value={options.headerShown === true}>
          {options.headerShown === true && options.headerTransparent === true ? (
            <BelowHeader fit={options.sheetAllowedDetents === "fitToContents"}>{screen}</BelowHeader>
          ) : (
            screen
          )}
        </OwnHeader>
      </RailHost>
    );
  if (FULL_SCREEN.has(route.name))
    return (
      <RailHost kind="full" pad={!PADS_ITSELF.has(route.name)}>
        {screen}
      </RailHost>
    );
  const pushed = !options.presentation && options.headerShown !== false && !OWN_HEADER.has(route.name);
  return <RailScreen onBack={pushed ? navigation.goBack : undefined}>{screen}</RailScreen>;
}
