import { useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { requireOptionalNativeModule, type EventSubscription } from "expo-modules-core";

type FoldModule = {
  isFoldable(): boolean;
  addListener(event: "foldable", listener: () => void): EventSubscription;
};

const native = Platform.OS === "ios" ? requireOptionalNativeModule<FoldModule>("MilagreFoldOrientation") : null;

function subscribe(change: () => void) {
  const subscription = native?.addListener("foldable", change);
  return () => subscription?.remove();
}

function foldable() {
  return native?.isFoldable() ?? false;
}

/** Whether this phone folds, as the iPhone Duo does: true once its window reports a hinge. */
export function useFoldable() {
  return useSyncExternalStore(subscribe, foldable);
}
