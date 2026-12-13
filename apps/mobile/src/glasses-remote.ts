import { Platform } from "react-native";
import { requireOptionalNativeModule, type EventSubscription } from "expo-modules-core";

type GlassesRemoteModule = {
  addListener(event: "remoteToggle", listener: () => void): EventSubscription;
  startSessionAsync(title: string, artist: string): Promise<void>;
  updateNowPlayingAsync(title: string, artist: string, rate: number): Promise<void>;
  stopSessionAsync(): Promise<void>;
};

export const glassesRemote = Platform.OS === "ios" ? requireOptionalNativeModule<GlassesRemoteModule>("MilagreGlassesRemote") : null;
