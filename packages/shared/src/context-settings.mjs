export const CONTEXT_DEFAULTS = Object.freeze({ buttonThreshold: 70, autoThreshold: 85, autoCompact: false, followUps: "now", compactWindow: null });
export const COMPACT_WINDOW_MIN = 100_000;
export const COMPACT_WINDOW_MAX = 1_000_000;
export const COMPACT_WINDOW_TITLE = "Claude compacts at";
export const COMPACT_WINDOW_DESCRIPTION =
  "Claude Code may compact 1M-token models at 400K to save usage. Full window keeps all of it. Chats pick up a change when they next start.";
export const compactWindowLabel = (tokens) =>
  tokens === null ? "Claude's default" : tokens >= COMPACT_WINDOW_MAX ? "Full window (1M)" : `${Math.round(tokens / 1000)}K tokens`;
export const compactWindowChoices = (current) =>
  [...new Set([null, 200_000, 400_000, 600_000, 800_000, COMPACT_WINDOW_MAX, current])].sort((a, b) => (a ?? 0) - (b ?? 0));
export const CONTEXT_GRADIENT_COLORS = ["#78b1b1", "#e0c271", "#f1933e", "#cf4e3e"];
export const CONTEXT_GRADIENT_STOPS = [0, 0.55, 0.78, 1];
export const CONTEXT_GRADIENT = "linear-gradient(90deg, #78b1b1 0%, #e0c271 55%, #f1933e 78%, #cf4e3e 100%)";
const tokens = (value) =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(COMPACT_WINDOW_MIN, Math.min(COMPACT_WINDOW_MAX, Math.round(value / 1000) * 1000)) : null;
const percent = (value, fallback, min, max) => Math.max(min, Math.min(max, typeof value === "number" && Number.isFinite(value) ? Math.round(value) : fallback));
export function normalizeContextSettings(value) {
  const buttonThreshold = percent(value?.buttonThreshold, 70, 5, 90);
  return {
    buttonThreshold,
    autoThreshold: percent(value?.autoThreshold, 85, buttonThreshold + 5, 95),
    autoCompact: value?.autoCompact === true,
    followUps: value?.followUps === "queue" ? "queue" : "now",
    compactWindow: tokens(value?.compactWindow),
  };
}
export function shouldAutoCompact(settings, usage) {
  return (
    settings.autoCompact &&
    Number.isFinite(usage?.used) &&
    Number.isFinite(usage?.size) &&
    usage.size > 0 &&
    (usage.used / usage.size) * 100 >= settings.autoThreshold
  );
}
