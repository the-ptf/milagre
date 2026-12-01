import { deviceSetting } from "./device-setting";
import { normalizeSnoozeMinutes, normalizeSnoozePresets, SNOOZE_DEFAULTS, type SnoozePreset } from "@milagre/shared/snooze";

const parsePresets = (saved: string) => {
  try {
    return normalizeSnoozePresets(JSON.parse(saved));
  } catch {
    return normalizeSnoozePresets(undefined);
  }
};

const minutesSetting = deviceSetting("milagre.snooze-minutes.v1", SNOOZE_DEFAULTS.minutes, (saved) => normalizeSnoozeMinutes(Number(saved)), String);
const presetsSetting = deviceSetting<SnoozePreset[]>("milagre.snooze-presets.v1", normalizeSnoozePresets(undefined), parsePresets, JSON.stringify);

export function useSnoozeMinutes(): [number, (next: number) => void] {
  const [minutes, set] = minutesSetting();
  return [minutes, (next) => set(normalizeSnoozeMinutes(next))];
}

/** The choices in every Chat's Snooze until menu. Kept per device, like Snooze for. */
export function useSnoozePresets(): [SnoozePreset[], (next: SnoozePreset[]) => void] {
  const [presets, set] = presetsSetting();
  return [presets, (next) => set(normalizeSnoozePresets(next))];
}
