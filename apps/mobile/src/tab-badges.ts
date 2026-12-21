import { sharedValue } from "./shared-value.ts";

const unreadRuns = sharedValue(false);
export const setUnreadRuns = unreadRuns.set;

/** Whether a Routine has a Run nobody has opened yet, for the Routines tab's badge. */
export const useUnreadRuns = unreadRuns.useValue;
