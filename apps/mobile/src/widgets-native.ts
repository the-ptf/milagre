import { requireOptionalNativeModule, type EventSubscription } from "expo-modules-core";
import { nativeActivity } from "./live-activity-native";

type NativeWidgets = {
  addListener(event: "widgetRoute", listener: () => void): EventSubscription;
  writeWidgetsAsync(snapshot: string): Promise<void>;
  writeAngeloAsync(look: string): Promise<void>;
  takeWidgetRouteAsync(): Promise<string | null>;
};
/** The home screen widgets: part of the Live Activity module on iPhone, a module of their own on Android. */
export const nativeWidgets: NativeWidgets | null = nativeActivity ?? requireOptionalNativeModule<NativeWidgets>("MilagreHomeWidgets");
