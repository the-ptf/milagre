import { MODEL_CATALOG } from "../model.ts";
import { PROVIDERS, currentModelId } from "@milagre/shared/providers";
import { unlistedPiModel } from "@milagre/shared/pi-models";
import type { AgentModels, ModelCapabilities, ModelOption, ModelProvider } from "../model";

export function mergeModels(reported: AgentModels | null, fallback: ModelOption[]): ModelOption[] {
  return PROVIDERS.flatMap((provider) => {
    const list = reported?.[provider];
    if (!list?.length) return fallback.filter((model) => model.provider === provider);
    const options: ModelOption[] = list.map(({ id, name, description, recommended, credits, contextWindow, group, local }) => ({
      id,
      name,
      provider,
      description,
      ...(recommended ? { recommended: true } : {}),
      ...(credits ? { credits } : {}),
      ...(contextWindow ? { contextWindow } : {}),
      ...(group ? { group } : {}),
      ...(local ? { local: true } : {}),
    }));
    return [...options.filter((model) => model.recommended), ...options.filter((model) => !model.recommended)];
  });
}

export function capabilitiesFrom(reported: AgentModels | null): ModelCapabilities | null {
  if (!reported) return null;
  const byId = (provider: ModelProvider) =>
    Object.fromEntries(
      (reported[provider] ?? []).map(({ id, efforts, defaultEffort, ultracode, fastMode }) => [
        id,
        { efforts, ...(defaultEffort ? { defaultEffort } : {}), ultracode, fastMode },
      ]),
    );
  return {
    codex: byId("codex"),
    claude: byId("claude"),
    antigravity: byId("antigravity"),
    kiro: byId("kiro"),
    grok: byId("grok"),
    opencode: byId("opencode"),
    pi: byId("pi"),
  };
}

export function resolveModel(models: ModelOption[], wanted: string | undefined, provider: ModelProvider): ModelOption {
  const id = currentModelId(wanted);
  return (
    models.find((model) => model.id === id) ??
    (provider === "pi" && id && models.some((model) => model.provider === "pi") ? unlistedPiModel(id) : undefined) ??
    models.find((model) => model.provider === provider && model.recommended) ??
    models.find((model) => model.provider === provider) ??
    models[0] ??
    MODEL_CATALOG.find((model) => model.provider === provider && model.recommended) ??
    MODEL_CATALOG.find((model) => model.provider === provider) ??
    MODEL_CATALOG[0]
  );
}

export function providerForId(id: string | undefined): ModelProvider {
  if (id?.startsWith("kiro:")) return "kiro";
  if (id?.startsWith("grok:")) return "grok";
  if (id?.startsWith("opencode:")) return "opencode";
  if (id?.startsWith("pi:") || id?.startsWith("ollama:")) return "pi";
  if (id?.startsWith("gemini") || id?.startsWith("antigravity:")) return "antigravity";
  return id?.startsWith("claude") ? "claude" : "codex";
}

export function keepIfSame<T>(previous: T, next: T): T {
  return JSON.stringify(previous) === JSON.stringify(next) ? previous : next;
}

export function nextSelection(
  models: ModelOption[],
  current: ModelOption,
  { defaultId, applyDefault, preferredProvider }: { defaultId: string; applyDefault: boolean; preferredProvider?: ModelProvider },
): ModelOption {
  if (models.length === 0) return current;
  const useDefault =
    applyDefault &&
    (preferredProvider === undefined ||
      providerForId(defaultId) === preferredProvider ||
      models.find((model) => model.id === defaultId)?.provider === preferredProvider);
  const wanted = useDefault ? defaultId : current.id;
  const provider = useDefault
    ? (models.find((model) => model.id === wanted)?.provider ?? providerForId(wanted))
    : ((applyDefault ? preferredProvider : undefined) ?? current.provider);
  const next = resolveModel(models, wanted, provider);
  return next.id === current.id && next.name === current.name && next.provider === current.provider ? current : next;
}
