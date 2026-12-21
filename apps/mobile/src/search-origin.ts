import { sharedValue } from "./shared-value.ts";

export type SearchOrigin = "chats" | "routines" | "pull-requests" | "settings";

const origin = sharedValue<SearchOrigin>("chats");

/** Records the tab the user was on, so Search lists what belongs to it first. */
export const setSearchOrigin = origin.set;

/** The last tab open before Search. */
export const useSearchOrigin = origin.useValue;
