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

const MINUTE = 60_000;
export const GLASSES_STANDBY_OPTIONS = [
  { id: "15m", label: "15 minutes", limitMs: 15 * MINUTE },
  { id: "1h", label: "1 hour", limitMs: 60 * MINUTE },
  { id: "4h", label: "4 hours", limitMs: 4 * 60 * MINUTE },
  { id: "8h", label: "8 hours", limitMs: 8 * 60 * MINUTE },
  { id: "never", label: "Never", limitMs: null },
] as const;

export type GlassesStandbyChoice = (typeof GLASSES_STANDBY_OPTIONS)[number]["id"];

export const glassesStandbyOption = (id: string) => GLASSES_STANDBY_OPTIONS.find((option) => option.id === id) ?? GLASSES_STANDBY_OPTIONS[1];

export const useGlassesStandbyLimit = deviceSetting<GlassesStandbyChoice>(
  "milagre.glasses-standby.v1",
  "1h",
  (saved) => glassesStandbyOption(saved).id,
  (value) => value,
);
