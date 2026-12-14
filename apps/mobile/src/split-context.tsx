import React, { createContext, useContext, useMemo } from "react";
import { Dimensions, useWindowDimensions } from "react-native";
import { useFrame } from "./safe-frame";
import { useFoldable } from "./foldable";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePathname } from "expo-router";
import { useSession } from "./session";
import { cardBottom, cardTop, widthClass, type WidthClass } from "./split-width";

type SplitLayout = {
  widthClass: WidthClass;
  available: boolean;
  dockable: boolean;
};

const LayoutContext = createContext<SplitLayout | null>(null);

/** The window's width class, the iPhone Duo's inner screen counted as an iPad's, for code above SplitProvider too (the root layout, the side panels). */
export function useWidthClass() {
  const { width, height } = useFrame();
  return widthClass(width, height, useFoldable());
}

export function SplitProvider({ children }: { children: React.ReactNode }) {
  const session = useSession();
  const pathname = usePathname();
  const kind = useWidthClass();
  const available = !!session.client && pathname !== "/" && pathname !== "/pair";
  const dockable = kind === "wide" && available;
  const layout = useMemo(() => ({ widthClass: kind, available, dockable }), [kind, available, dockable]);
  return <LayoutContext.Provider value={layout}>{children}</LayoutContext.Provider>;
}

export function useSplitLayout() {
  const layout = useContext(LayoutContext);
  if (!layout) throw new Error("The split layout needs SplitProvider.");
  return layout;
}

export function useCardMargins() {
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const screen = Dimensions.get("screen");
  const { top, controls } = cardTop(insets.top, window.width < screen.width || window.height < screen.height);
  const { bottom, inset } = cardBottom(insets.bottom, top);
  // The safe area a card's content lays out with: none, but for the window controls over its corner and the home indicator below it.
  const content = useMemo(() => ({ top: controls, right: 0, bottom: inset, left: 0 }), [controls, inset]);
  const below = useMemo(() => ({ top: 0, right: 0, bottom: inset, left: 0 }), [inset]);
  return { top, bottom, controls, content, below };
}
