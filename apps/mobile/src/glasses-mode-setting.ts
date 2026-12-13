import { deviceSetting } from "./device-setting";

export const useGlassesMode = deviceSetting(
  "milagre.glasses-mode.v1",
  false,
  (saved) => saved === "on",
  (value) => (value ? "on" : "off"),
  {
    reportFailures: true,
  },
);
