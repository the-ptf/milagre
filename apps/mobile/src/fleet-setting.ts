import { FLEET_CHANNEL_TOKEN } from "@milagre/shared/fleet";
import { deviceSetting } from "./device-setting";
import { pairingStorage } from "./pairing-storage";

export const useFleetSetting = deviceSetting(
  "milagre.fleet.enabled.v1",
  false,
  (saved) => saved === "on",
  (enabled) => (enabled ? "on" : "off"),
  { reportFailures: true, storage: pairingStorage },
);

export function requireFleetSetting(token: string) {
  if (token === FLEET_CHANNEL_TOKEN && !useFleetSetting.get()) throw new Error("Turn on Fleet in Settings › Church on this device.");
}
