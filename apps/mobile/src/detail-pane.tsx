import type { ReactNode } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { usePanelWidth } from "./panel-width";
import { useSplit } from "./split-context";
import { CARD_MARGIN, DOCK_GUTTER, chatAreaWidth, clampPanelWidth, widthClass } from "./split-width";
import { chrome, radius } from "./design-tokens";
import { useTheme } from "./theme";
import { CircleButton, SheetHeader } from "./ui";

const MIN_LIST = 360;

/** How wide the item picked beside a page's list is on an iPad (the docked panel's width); null where the list has the window (a phone, a narrow window). */
export function useDetailPaneWidth(): number | null {
  const window = useWindowDimensions();
  const { pinned } = useSplit();
  const saved = usePanelWidth();
  if (widthClass(window.width) === "compact") return null;
  const area = chatAreaWidth(window.width, pinned);
  const width = clampPanelWidth(area, saved);
  return area - width - DOCK_GUTTER - CARD_MARGIN >= MIN_LIST ? width : null;
}

/** The item picked on an iPad page (a Routine, an Orchestrator task), in a card beside the list, as desktop shows it beside its list. */
export function DetailPane({
  width,
  title,
  trailing,
  closeLabel = "Close",
  onClose,
  children,
}: {
  width: number;
  title?: string;
  closeLabel?: string;
  trailing?: ReactNode;
  onClose?: () => void;
  children: ReactNode;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        s.card,
        {
          width,
          marginTop: insets.top + chrome.header + CARD_MARGIN,
          marginBottom: Math.max(insets.bottom, CARD_MARGIN),
          backgroundColor: colors.page,
          borderColor: colors.lineStrong,
          boxShadow: colors.shadowCard,
        },
      ]}
    >
      {onClose ? <SheetHeader title={title} leading={<CircleButton label={closeLabel} icon={Cancel01Icon} onPress={onClose} />} trailing={trailing} /> : null}
      <View style={{ flex: 1 }}>{children}</View>
    </View>
  );
}

const s = StyleSheet.create({
  card: {
    marginLeft: DOCK_GUTTER,
    marginRight: CARD_MARGIN,
    borderRadius: radius.sheet,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
});
