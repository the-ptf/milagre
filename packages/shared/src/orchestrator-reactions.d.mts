export type Reactor = "user" | "bot";

export interface MessageReaction {
  emoji: string;
  by: Reactor;
  at: number;
}

export interface ReactionChip {
  emoji: string;
  by: Reactor[];
  mine: boolean;
}

/** The five shown first in the reaction bar: thumbs up, thumbs down, heart, laugh and party. */
export const QUICK_REACTIONS: readonly string[];
/** The rest, behind the bar's More button. */
export const MORE_REACTIONS: readonly string[];
export const REACTORS: readonly Reactor[];
export const REACT_TOOL: "orchestrator_react";
export function isReactionEmoji(value: unknown): value is string;
export function normalizeReactions(raw: unknown): MessageReaction[];
export function reactionsField(raw: unknown): { reactions?: MessageReaction[] };
export function withReaction(reactions: readonly MessageReaction[] | undefined, by: Reactor, emoji: string | null, at: number): MessageReaction[];
export function ownReaction(reactions: readonly MessageReaction[] | undefined): string | null;
export function toggledReaction(reactions: readonly MessageReaction[] | undefined, emoji: string): string | null;
export function reactionChips(reactions: readonly MessageReaction[] | undefined): ReactionChip[];
export function reactionLabel(chip: ReactionChip, name: string): string;
