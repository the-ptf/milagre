import { ORCHESTRATOR_DEFAULTS } from "@milagre/shared/orchestrator";
import { sharedValue } from "./shared-value.ts";

const picked = sharedValue(ORCHESTRATOR_DEFAULTS.mascotAvatar);

/** Shows the home Orchestrator's mascot shape everywhere a Mascot draws without an `avatar` of its own. */
export const showMascotAvatar = picked.set;

/** The home Orchestrator's mascot shape, an id from MASCOT_AVATARS. */
export const useMascotAvatar = picked.useValue;
