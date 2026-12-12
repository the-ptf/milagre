import { useState, type ReactNode } from "react";
import { View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import { useTheme } from "./theme";
import { radius } from "./design-tokens";
import { tap } from "./ui";

const HOLD_MS = 300;
const MIN = 12;

/** A box drawn over the page, as fractions of the view it covers. */
export type DrawnArea = { x: number; y: number; w: number; h: number };
type Rect = { left: number; top: number; width: number; height: number };

const rectOf = (x0: number, y0: number, x1: number, y1: number): Rect => ({
  left: Math.min(x0, x1),
  top: Math.min(y0, y1),
  width: Math.abs(x1 - x0),
  height: Math.abs(y1 - y0),
});

/**
 * Over a page that takes comments: a touch held for a moment and then dragged draws a dashed box, and letting go hands
 * it over as fractions of the view. A tap, and a drag that starts at once, still reach the page.
 */
export function AreaDraw({ enabled, onArea, children }: { enabled: boolean; onArea: (area: DrawnArea) => void; children: ReactNode }) {
  const { colors } = useTheme();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [rect, setRect] = useState<Rect | null>(null);
  const pan = usePanGesture({
    enabled,
    runOnJS: true,
    activateAfterLongPress: HOLD_MS,
    onActivate: (event) => {
      tap();
      setRect(rectOf(event.x - event.translationX, event.y - event.translationY, event.x, event.y));
    },
    onUpdate: (event) => {
      setRect(rectOf(event.x - event.translationX, event.y - event.translationY, event.x, event.y));
    },
    onDeactivate: (event) => {
      const drawn = rectOf(event.x - event.translationX, event.y - event.translationY, event.x, event.y);
      setRect(null);
      if (event.canceled || !size.width || !size.height || drawn.width < MIN || drawn.height < MIN) return;
      onArea({ x: drawn.left / size.width, y: drawn.top / size.height, w: drawn.width / size.width, h: drawn.height / size.height });
    },
  });
  return (
    <GestureDetector gesture={pan}>
      <View collapsable={false} style={{ flex: 1, minHeight: 0 }} onLayout={(event) => setSize(event.nativeEvent.layout)}>
        {children}
        {rect && (
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              ...rect,
              borderWidth: 1.5,
              borderStyle: "dashed",
              borderRadius: radius.chip,
              borderColor: colors.orange,
              backgroundColor: colors.orangeTint,
            }}
          />
        )}
      </View>
    </GestureDetector>
  );
}

/** A draft's box on the page, where its pin sits, sized in the page's own pixels times `scale`. */
export function AreaOutline({ x, y, width, height, solid }: { x: number; y: number; width: number; height: number; solid?: boolean }) {
  const { colors } = useTheme();
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        left: x,
        top: y,
        width,
        height,
        borderWidth: 1.5,
        borderStyle: solid ? "solid" : "dashed",
        borderRadius: radius.chip,
        borderColor: solid ? colors.ink : colors.orange,
      }}
    />
  );
}
