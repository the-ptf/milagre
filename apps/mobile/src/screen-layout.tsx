import type { ReactElement } from "react";
import { paneScreenLayout } from "./beside-session";
import { RailHost, RailScreen } from "./side-rail";

const FULL_SCREEN = new Set(["viewer", "diagram-sheet", "simulator-sheet", "terminal-sheet", "artifact-sheet"]);
const PADS_ITSELF = new Set(["viewer", "diagram-sheet", "simulator-sheet"]);
const OWN_HEADER = new Set(["index", "chat"]);

type Props = {
  route: { name: string };
  navigation: { goBack: () => void };
  options: { presentation?: string; sheetAllowedDetents?: unknown; headerShown?: boolean };
  children: ReactElement;
};

/** Every screen of the window's Stack: its rail (a sheet's, a full-screen page's, or the window's), then its pane session. */
export function rootScreenLayout({ route, navigation, options, children }: Props) {
  const screen = paneScreenLayout({ route, options, children });
  if (options.presentation === "formSheet")
    return (
      <RailHost kind="sheet" fit={options.sheetAllowedDetents === "fitToContents"}>
        {screen}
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
