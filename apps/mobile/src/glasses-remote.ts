import { Platform } from "react-native";
import { requireOptionalNativeModule, type EventSubscription } from "expo-modules-core";

type GlassesRemoteModule = {
  addListener(event: "remoteToggle", listener: (event?: { command?: "play" | "pause" | "toggle" }) => void): EventSubscription;
  addListener(event: "routeChange", listener: (event?: { reason?: number }) => void): EventSubscription;
  startSessionAsync(title: string, artist: string): Promise<void>;
  updateNowPlayingAsync(title: string, artist: string, rate: number): Promise<void>;
  holdMicrophoneAsync(): Promise<void>;
  releaseMicrophoneAsync(): Promise<void>;
  openCallLinkAsync(): Promise<void>;
  trace(message: string): void;
  stopSessionAsync(): Promise<void>;
};

export const glassesRemote = Platform.OS === "ios" ? requireOptionalNativeModule<GlassesRemoteModule>("MilagreGlassesRemote") : null;
