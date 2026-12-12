import type { ChatMessage } from "./model.ts";

export const CHOICE: RegExp;
export const UNCHOICE: RegExp;
export function chosenDesign(bodies: string[]): { id: string; version: number } | null;
/**
 * The titles of the designs a Chat offered as options and the user hasn't picked from: two or more designs in one
 * group, shown since the last choice. Empty while a choice stands or the Chat showed fewer than two in any group.
 */
export function designsToPick(messages: readonly Pick<ChatMessage, "role" | "body" | "steps">[]): string[];
