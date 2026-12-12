import { parseModelPins, toggleModelPin, type ModelPins } from "@milagre/shared/model-pins";
import type { ModelOption } from "@milagre/shared/model";
import { deviceSetting } from "./device-setting";

const useStoredPins = deviceSetting<ModelPins>(
  "milagre.model-pins.v1",
  [],
  (saved) => {
    try {
      return parseModelPins(JSON.parse(saved));
    } catch {
      return [];
    }
  },
  (pins) => JSON.stringify(pins),
);

/** The models starred on this phone, and a toggle. */
export function useModelPins(): [ModelPins, (model: Pick<ModelOption, "provider" | "id">) => void] {
  const [pins, setPins] = useStoredPins();
  return [pins, (model) => setPins(toggleModelPin(useStoredPins.get(), model))];
}
