import { useFleetSetting } from "../../lib/fleet-setting";
import { DeviceAllowPrompt } from "../DeviceAllowPrompt";
import { FleetRequests } from "./FleetRequests";

export function JoinPrompt() {
  return useFleetSetting() ? <FleetRequests /> : <DeviceAllowPrompt />;
}
