import { useEffect } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { space } from "./design-tokens";
import { Mascot } from "./mascot";
import { BottomToast } from "./primitives/toast";

const TOAST_MS = 5000;

/** What the Orchestrator did with a task ("Started in <Project>"), with Undo and Open, over the bottom of the page for a few seconds. */
export function StartedToast({
  text,
  color,
  bottom,
  onUndo,
  onOpen,
  onHide,
}: {
  text: string;
  color: string;
  bottom?: number;
  onUndo: () => void;
  onOpen: () => void;
  onHide: () => void;
}) {
  const insets = useSafeAreaInsets();
  useEffect(() => {
    const timer = setTimeout(onHide, TOAST_MS);
    return () => clearTimeout(timer);
  }, [onHide]);
  return (
    <BottomToast
      bottom={bottom ?? Math.max(insets.bottom + space.lg, space.xxl)}
      text={text}
      mark={<Mascot size={24} color={color} mood="happy" onInk />}
      actions={[
        { label: "Undo", onPress: onUndo },
        { label: "Open", onPress: onOpen },
      ]}
      ms={TOAST_MS}
    />
  );
}
