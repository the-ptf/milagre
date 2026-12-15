export const QUICK_REACTIONS = Object.freeze(["👍", "👎", "❤️", "😂", "🎉"]);
export const MORE_REACTIONS = Object.freeze([
  "🙏",
  "👀",
  "🔥",
  "✅",
  "💯",
  "👏",
  "🙌",
  "🚀",
  "😮",
  "😢",
  "🤔",
  "😅",
  "😍",
  "🥳",
  "😎",
  "🤝",
  "💪",
  "⭐",
  "💡",
  "⚠️",
  "❌",
  "🐛",
  "☕",
  "🫡",
]);
export const REACTORS = Object.freeze(["user", "bot"]);
export const REACT_TOOL = "orchestrator_react";

const EMOJI_MAX = 16;

/** One emoji and nothing else: no words, no spaces, no more than a family or a flag. */
export function isReactionEmoji(value) {
  if (typeof value !== "string" || !value || value.length > EMOJI_MAX || /\s/.test(value)) return false;
  return (
    /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\u{200d}|\u{fe0f}|\u{20e3}|\p{Emoji_Modifier}|[#*0-9])+$/u.test(value) &&
    /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(value)
  );
}

/** The reactions on one message: at most one from each side, oldest first. */
export function normalizeReactions(raw) {
  if (!Array.isArray(raw)) return [];
  const kept = new Map();
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null || !REACTORS.includes(entry.by) || !isReactionEmoji(entry.emoji)) continue;
    kept.set(entry.by, { emoji: entry.emoji, by: entry.by, at: Number.isFinite(entry.at) ? entry.at : 0 });
  }
  return [...kept.values()].sort((a, b) => a.at - b.at);
}

/** A saved message's `reactions`, left out when it has none. */
export function reactionsField(raw) {
  const reactions = normalizeReactions(raw);
  return reactions.length ? { reactions } : {};
}

/** Sets `by`'s reaction to `emoji`, replacing the one it had; null takes it off. */
export function withReaction(reactions, by, emoji, at) {
  const others = normalizeReactions(reactions).filter((entry) => entry.by !== by);
  if (emoji === null) return others;
  if (!isReactionEmoji(emoji)) return normalizeReactions(reactions);
  return [...others, { emoji, by, at }];
}

/** The owner's reaction on a message, or null. */
export function ownReaction(reactions) {
  return reactions?.find((entry) => entry.by === "user")?.emoji ?? null;
}

/** What a tap on `emoji` sets: the same emoji again takes it off. */
export function toggledReaction(reactions, emoji) {
  return ownReaction(reactions) === emoji ? null : emoji;
}

/** The chips under a message: one per emoji, with who put it there and whether the owner did. */
export function reactionChips(reactions) {
  const chips = [];
  for (const entry of reactions ?? []) {
    const chip = chips.find((item) => item.emoji === entry.emoji);
    if (chip) chip.by.push(entry.by);
    else chips.push({ emoji: entry.emoji, by: [entry.by] });
  }
  return chips.map((chip) => ({ ...chip, mine: chip.by.includes("user") }));
}

/** What a screen reader says for a chip: "❤️ from you and Angelo". */
export function reactionLabel(chip, name) {
  const who = chip.by.map((by) => (by === "user" ? "you" : name)).join(" and ");
  return `${chip.emoji} from ${who}`;
}
