import type { SecretInput, SecretSummary } from "./secrets.mjs";
export type CallLanguage = "en" | "pt";
export interface CallVoice {
  id: string;
  name: string;
  description: string;
}
export const CALL_VOICES: Readonly<Record<CallLanguage, readonly CallVoice[]>>;
export const CALL_LANGUAGES: readonly { value: CallLanguage; label: string; whisper: string; reply: string }[];
export function normalizeCallLanguage(raw: unknown): CallLanguage;
export const CALL_SPEEDS: readonly number[];
export function normalizeCallSpeed(raw: unknown): number;
export interface RealtimeModel {
  id: string;
  name: string;
  description: string;
}
export const REALTIME_MODELS: readonly RealtimeModel[];
export function normalizeRealtimeModel(raw: unknown): string;
export const REALTIME_KEY_SECRET: "REALTIME_VOICE_KEY";
export const REALTIME_COPY: Readonly<{
  description: string;
  model: string;
  key: string;
  keyDescription: string;
  keyMissing: string;
  keyPlaceholder: string;
  save: string;
}>;
export function realtimeKeyStatus(secrets: readonly { name: string; hint: string | null }[] | null | undefined): string;
export function realtimeKeyInput(
  value: string,
  existing: Pick<SecretSummary, "projects" | "delivery" | "askEachUse" | "unattended" | "note"> | null | undefined,
): SecretInput & { name: "REALTIME_VOICE_KEY"; value: string };
export const VOICE_DEFAULTS: Readonly<Record<CallLanguage, string>>;
export function normalizeCallVoices(raw: unknown): Record<CallLanguage, string>;
export function spokenLanguage(text: string): CallLanguage;
export function englishTerm(word: string): boolean;
export function callLength(messages: readonly { at: number }[]): string;
export function speechSentences(text: string): string[];
export function speakableDraft(text: string, closed?: boolean): string;
export function spokenAnswer(text: string): string;
export function unsaid(reply: string, spoken: string): string;
