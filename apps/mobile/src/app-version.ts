import { Platform } from "react-native";
import Constants from "expo-constants";
import { hotUpdater } from "./hot-updater";

/**
 * The line under Settings that says what is running: the app version, its native build number, the fingerprint an
 * update must match, and, while a downloaded update runs, that update's commit (`hot-updater deploy` sets
 * EXPO_PUBLIC_GIT_COMMIT; an update published without it shows its release label). Parts the build doesn't know are
 * left out.
 */
export function appVersionLine(): string {
  const build = Platform.OS === "ios" ? Constants.platform?.ios?.buildNumber : Constants.platform?.android?.versionCode;
  const label = hotUpdater.getReleaseLabel();
  const update = label === null ? undefined : process.env.EXPO_PUBLIC_GIT_COMMIT?.trim() || `v${label}`;
  return [Constants.expoConfig?.version, build, hotUpdater.getFingerprintHash()?.slice(0, 8), update]
    .filter((part) => part !== undefined && part !== null && `${part}` !== "")
    .join(" · ");
}
