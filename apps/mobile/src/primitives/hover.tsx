import { useState, useSyncExternalStore } from "react";
import { View, type PointerEvent, type StyleProp, type ViewProps, type ViewStyle } from "react-native";

/** Pointer events also come from touches (pointerType "touch"); only a trackpad, mouse or pencil hovers. */
const hovers = (event: { nativeEvent: { pointerType?: string } }) => event.nativeEvent.pointerType !== "touch";

let pointing = false;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const notePointer = (next: boolean) => {
  if (next === pointing) return;
  pointing = next;
  for (const listener of listeners) listener();
};

/** Records the kind of pointer pressing anywhere below the view that takes it, so a finger on any control brings touch layouts back. */
export const notePointerDown = (event: PointerEvent) => notePointer(hovers(event));

/** Whether the last pointer seen (pressing anywhere, or over a hoverable view) was a trackpad, mouse or pencil rather than a finger. */
export function usePointing() {
  return useSyncExternalStore(subscribe, () => pointing);
}

/** Whether an iPad pointer (trackpad, mouse or pencil) is over a view. A finger never hovers, so phones never see it. */
export function useHover() {
  const [hovered, setHovered] = useState(false);
  return {
    hovered,
    onPointerEnter: (event: PointerEvent) => {
      const hovering = hovers(event);
      notePointer(hovering);
      if (hovering) setHovered(true);
    },
    onPointerLeave: () => setHovered(false),
  };
}

/** A view that takes `hoverStyle` while the pointer is over it, as desktop rows highlight under the mouse. */
export function HoverView({ style, hoverStyle, ...props }: ViewProps & { hoverStyle?: StyleProp<ViewStyle> }) {
  const { hovered, ...pointer } = useHover();
  return <View {...props} {...pointer} style={[style, hovered && hoverStyle]} />;
}
