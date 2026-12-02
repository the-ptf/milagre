import type { ReportedModel } from "./model.ts";

/** One model OpenCode's server lists, as `openCodeModels` takes it. */
export interface OpenCodeAgentOption {
  value: string;
  name?: string;
  description?: string;
  efforts?: readonly string[];
  contextWindow?: number;
}

export const OPENCODE_GROUPS: Readonly<Record<"opencode-go" | "opencode", string>>;
export const OPENCODE_AGENT_OPTIONS: readonly OpenCodeAgentOption[];
export function openCodeModelId(value: string): string;
export function resolveOpenCodeModel(model: string | undefined): string | undefined;
export function openCodeEfforts(variants: readonly string[] | undefined): string[];
export function openCodeHelperModel(values: readonly string[] | undefined): string | undefined;
export function openCodeModels(options: readonly OpenCodeAgentOption[] | null | undefined): ReportedModel[];
