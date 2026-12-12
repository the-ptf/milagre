import type { ChatMessage } from "./model.ts";

export const CHOICE: RegExp;
export const UNCHOICE: RegExp;
export function chosenDesign(bodies: string[]): { id: string; version: number } | null;
/** A design offered as an option to pick from. */
export interface DesignOption {
  id: string;
  title: string;
}
/**
 * The designs a Chat offered as options and the user hasn't picked from: two or more designs in one group, shown
 * since the last choice. Empty while a choice stands or the Chat showed fewer than two in any group. Only a choice
 * from the designs shown since the last one starts a new round; taking a choice back brings back the current round.
 */
export function designsToPick(messages: readonly Pick<ChatMessage, "role" | "body" | "steps">[]): DesignOption[];
