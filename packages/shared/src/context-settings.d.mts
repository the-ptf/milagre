import type { ContextUsage } from "./model";
export interface ContextSettings {
  buttonThreshold: number;
  autoThreshold: number;
  autoCompact: boolean;
  /** A message sent while a turn runs: steer it, or wait for the turn to end. */
  followUps: "now" | "queue";
  /** Tokens at which Claude Code compacts its Chats on this computer; null keeps Claude Code's own default. */
  compactWindow: number | null;
}
export const CONTEXT_DEFAULTS: Readonly<ContextSettings>;
export const COMPACT_WINDOW_MIN: number;
export const COMPACT_WINDOW_MAX: number;
export const COMPACT_WINDOW_TITLE: string;
export const COMPACT_WINDOW_DESCRIPTION: string;
export function compactWindowLabel(tokens: number | null): string;
/** The windows to offer, Claude's default first, with the current one even when no preset matches it. */
export function compactWindowChoices(current: number | null): (number | null)[];
export const CONTEXT_GRADIENT_COLORS: [string, string, string, string];
export const CONTEXT_GRADIENT_STOPS: [number, number, number, number];
export const CONTEXT_GRADIENT: string;
export function normalizeContextSettings(value: unknown): ContextSettings;
export function shouldAutoCompact(settings: ContextSettings, usage?: ContextUsage): boolean;
