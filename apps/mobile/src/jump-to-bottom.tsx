import type { ReactNode } from "react";
import { View, useWindowDimensions } from "react-native";
import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { EdgeFade } from "./bottom-fade";
import { GlassIconButton } from "./ui";

/**
 * The Chat's composer dock and, while the transcript is scrolled up, the Go to bottom button above it on a fade, so the
 * button and the composer's chips sit on a clean edge instead of over a card. `solid` turns the fade solid (an iPad).
 */
export function JumpToBottom({
  shown,
  dockHeight,
  solid,
  onPress,
  children,
}: {
  shown: boolean;
  dockHeight: number;
  solid: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  const { width } = useWindowDimensions();
  const ramp = solid ? 28 : 0;
  return (
    <>
      {shown && <EdgeFade edge="bottom" height={dockHeight + 56 + ramp} width={width} solid={solid} ramp={ramp || undefined} />}
      {children}
      {shown && (
        <View pointerEvents="box-none" style={{ position: "absolute", left: 0, right: 0, bottom: dockHeight, height: 56, alignItems: "center" }}>
          <GlassIconButton label="Go to bottom" systemImage="chevron.down" icon={ArrowDown01Icon} onPress={onPress} />
        </View>
      )}
    </>
  );
}
