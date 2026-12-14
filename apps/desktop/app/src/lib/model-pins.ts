import { useSyncExternalStore } from "react";
import { parseModelPins, toggleModelPin, type ModelPins } from "@milagre/shared/model-pins";
import type { ModelOption } from "@milagre/shared/model";
import { deviceStore } from "./device-store.ts";

const pins = deviceStore<ModelPins>("milagre.modelPins", parseModelPins, []);

export function useModelPins(): [ModelPins, (model: Pick<ModelOption, "provider" | "id">) => void] {
  return [useSyncExternalStore(pins.subscribe, pins.get), (model) => pins.set(toggleModelPin(pins.get(), model))];
}
