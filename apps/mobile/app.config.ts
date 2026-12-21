import type { ConfigContext, ExpoConfig } from "expo/config";

const DEV_ID = "com.victorlucas.milagre.dev";

function devApp(config: ExpoConfig): ExpoConfig {
  return {
    ...config,
    name: "Milagre Dev",
    icon: "./assets/icon-dev.png",
    scheme: ["milagre-dev"],
    ios: { ...config.ios, bundleIdentifier: DEV_ID, icon: "./assets/icon-dev.png" },
    android: { ...config.android, package: DEV_ID },
    plugins: config.plugins?.map((plugin) =>
      Array.isArray(plugin) && plugin[0] === "@hot-updater/expo" ? [plugin[0], { ...plugin[1], channel: "dev" }] : plugin,
    ),
  };
}

export default ({ config }: ConfigContext): ExpoConfig => (process.env.APP_VARIANT === "dev" ? devApp(config as ExpoConfig) : (config as ExpoConfig));
