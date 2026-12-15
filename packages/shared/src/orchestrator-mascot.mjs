export const ORCHESTRATOR_MASCOT = Object.freeze({
  version: 1,
  id: "pebble",
  name: "Pebble",
  body: Object.freeze({ path: "M50 18C70 18 88 32 88 54C88 74 72 86 50 86C28 86 12 74 12 54C12 32 30 18 50 18Z" }),
  eyes: Object.freeze({ x: 50, y: 50, spacing: 18, scale: 1.25 }),
});
export const MASCOT_COLORS = Object.freeze(["#ffffff", "#3e9afd", "#3cbb72", "#f68f3c", "#ad46ff", "#ee5c61"]);
/** The shapes the mascot can take: Pebble, then open-bot-avatar's built-in examples, drawn by @milagre/shared/mascot-avatars. */
export const MASCOT_AVATARS = Object.freeze(
  [
    { id: "pebble", name: "Pebble" },
    { id: "controller", name: "Controller" },
    { id: "barbell", name: "Barbell" },
    { id: "mug", name: "Mug" },
    { id: "lightbulb", name: "Lightbulb" },
    { id: "chat", name: "Chat" },
    { id: "sprout", name: "Sprout" },
    { id: "watering-can", name: "Watering Can" },
  ].map((avatar) => Object.freeze(avatar)),
);

/** The colour of an icon drawn on the mascot's colour: near-black on a light mascot (white, say), white on the rest. */
export function inkOnMascot(color) {
  const channel = (offset) => {
    const value = parseInt(color.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const light = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5) > 0.45;
  return light ? "#111418" : "#ffffff";
}
