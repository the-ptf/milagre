import { parseModelPins, toggleModelPin, type ModelPins } from "@milagre/shared/model-pins";
import type { ModelOption } from "@milagre/shared/model";
import { deviceSetting } from "./device-setting";

const useStoredPins = deviceSetting<ModelPins | null>(
  "milagre.model-pins.v1",
  null,
  (saved) => {
    try {
      return parseModelPins(JSON.parse(saved));
    } catch {
      return [];
    }
  },
  (pins) => JSON.stringify(pins),
  { whenMissing: [] },
);

/** The models starred on this phone, and a toggle. */
export function useModelPins(): [ModelPins, ((model: Pick<ModelOption, "provider" | "id">) => void) | undefined] {
  const [pins, setPins] = useStoredPins();
  if (pins === null) return [[], undefined];
  return [pins, (model) => setPins(toggleModelPin(useStoredPins.get() ?? pins, model))];
}
