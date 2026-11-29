import type { ReactNode } from "react";
import { View } from "react-native";
import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { GlassIconButton } from "./ui";

/** The Chat's composer dock and, while the transcript is scrolled up, the Go to bottom button above it. The transcript keeps scrolling behind both. */
export function JumpToBottom({ shown, dockHeight, onPress, children }: { shown: boolean; dockHeight: number; onPress: () => void; children: ReactNode }) {
  return (
    <>
      {children}
      {shown && (
        <View pointerEvents="box-none" style={{ position: "absolute", left: 0, right: 0, bottom: dockHeight, height: 56, alignItems: "center" }}>
          <GlassIconButton label="Go to bottom" systemImage="chevron.down" icon={ArrowDown01Icon} onPress={onPress} />
        </View>
      )}
    </>
  );
}
