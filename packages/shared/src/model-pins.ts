import type { EffortLevel, ModelCapability, ModelOption } from "./model.ts";
import { effortFor } from "./model-options.ts";

/** Starred models, as `provider:id` keys, newest last. Kept per device, like Chat pins. */
export type ModelPins = readonly string[];

export function modelPinKey(model: Pick<ModelOption, "provider" | "id">): string {
  return `${model.provider}:${model.id}`;
}

export function parseModelPins(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const keys = raw.filter((key): key is string => typeof key === "string" && /^[a-z]+:.+/.test(key));
  return [...new Set(keys)];
}

export function toggleModelPin(pins: ModelPins, model: Pick<ModelOption, "provider" | "id">): string[] {
  const key = modelPinKey(model);
  return pins.includes(key) ? pins.filter((item) => item !== key) : [...pins, key];
}

/** A provider's rows with its starred models first, in the order they were starred. */
export function pinnedFirst<T extends Pick<ModelOption, "provider" | "id">>(models: T[], pins: ModelPins): { pinned: T[]; rest: T[] } {
  const pinned = pins.flatMap((key) => models.filter((model) => modelPinKey(model) === key));
  return { pinned, rest: models.filter((model) => !pinned.includes(model)) };
}

/** Effort levels the picker offers: the model's own, then Ultra where the model runs Ultracode. */
export function pickerEfforts(capability: ModelCapability): EffortLevel[] {
  return capability.ultracode && !capability.efforts.includes("ultra") ? [...capability.efforts, "ultra"] : capability.efforts;
}

/** The level the picker shows as picked: Ultra while Ultracode is on, otherwise the effort the model takes. */
export function pickerEffort(capability: ModelCapability, effort: EffortLevel, ultracode: boolean): EffortLevel | undefined {
  if (capability.ultracode && ultracode && !capability.efforts.includes("ultra")) return "ultra";
  return effortFor(capability, effort);
}

/** What picking a level sets: Ultra is Ultracode on the model's highest effort, any other level turns Ultracode off. */
export function effortPick(capability: ModelCapability, level: EffortLevel): { effort: EffortLevel; ultracode: boolean } {
  if (level === "ultra" && capability.ultracode && !capability.efforts.includes("ultra"))
    return { effort: capability.efforts.at(-1) ?? level, ultracode: true };
  return { effort: level, ultracode: false };
}
