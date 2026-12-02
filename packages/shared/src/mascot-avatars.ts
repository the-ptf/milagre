import { getExample, type AvatarDefinition } from "open-bot-avatar";
import { ORCHESTRATOR_DEFAULTS, ORCHESTRATOR_MASCOT } from "./orchestrator.mjs";

const PEBBLE = ORCHESTRATOR_MASCOT as unknown as AvatarDefinition;

/** The definition the mascot draws for an id from MASCOT_AVATARS; Pebble for one this version doesn't know. */
export function mascotDefinition(id: string | null | undefined): AvatarDefinition {
  if (!id || id === ORCHESTRATOR_DEFAULTS.mascotAvatar) return PEBBLE;
  return getExample(id) ?? PEBBLE;
}
