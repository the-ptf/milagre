import type { AgentModels, ModelProvider } from "./model.ts";

export interface DirectRunOptions {
  provider: ModelProvider;
  model?: string;
  effort?: string;
  fastMode?: boolean;
  ultracode?: boolean;
}
export interface DirectRunRequest extends DirectRunOptions {
  prompt: string;
  project?: string;
  context?: boolean;
}
export function parseDirectRun(text: unknown): DirectRunRequest | null;
export function isDirectRun(text: unknown): boolean;
export function resolveDirectModel(
  request: DirectRunOptions,
  catalog: AgentModels,
): DirectRunOptions & { model: string; fastMode: boolean; ultracode: boolean };
