import { useEffect } from "react";
import { BackHandler, Platform } from "react-native";
export function useBrowserBack(docked: boolean, visible: boolean, controls: { backOrLeave(close: () => void): void } | null, close: () => void) {
  useEffect(() => {
    if (Platform.OS !== "android" || docked || !visible || !controls) return;
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {
      controls.backOrLeave(close);
      return true;
    });
    return () => listener.remove();
  }, [docked, visible, controls, close]);
}
