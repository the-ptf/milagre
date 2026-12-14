import { HotUpdater } from "@hot-updater/react-native";

const apiKey = process.env.EXPO_PUBLIC_HOT_UPDATER_API_KEY ?? "";

export const updatesEnabled = !__DEV__ && apiKey !== "";

export const hotUpdater = HotUpdater.init({
  baseURL: "https://updates.milagre.cloud",
  requestHeaders: { "x-api-key": apiKey },
});
