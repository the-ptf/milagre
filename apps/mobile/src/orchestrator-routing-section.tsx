import type { AgentModels } from "@milagre/shared/model";
import type { OrchestratorSettings } from "@milagre/shared/orchestrator";
import { modelName } from "./orchestrator-board";
import { MenuRow } from "./orchestrator-section";
import type { MenuSection } from "./primitives/menu";
import { Group } from "./settings-list";
import { modelsFor } from "./turn-options";

type Save = (patch: Partial<OrchestratorSettings>) => void;

function modelSections(choice: OrchestratorSettings["router"], models: AgentModels | null): MenuSection[] {
  return (["claude", "codex"] as const).map((provider) => ({
    title: provider === "claude" ? "Claude" : "Codex",
    items: modelsFor(provider, models).map((model) => ({
      id: `${provider}:${model.id}`,
      title: model.name,
      checked: choice.provider === provider && choice.model === model.id,
    })),
  }));
}

/** The provider and model of a picked `provider:model` row, or null for one this menu doesn't offer. */
function pickedModel(id: string): OrchestratorSettings["router"] | null {
  const [provider, ...rest] = id.split(":");
  return provider === "claude" || provider === "codex" ? { provider, model: rest.join(":") } : null;
}

export function RoutingSection({ settings, models, save }: { settings: OrchestratorSettings; models: AgentModels | null; save: Save }) {
  return (
    <Group inset={0}>
      <MenuRow
        title="Router model"
        subtitle="Reads your prompt, notes and Project hints, on your account"
        value={modelName(settings.router.provider, settings.router.model, models)}
        sections={modelSections(settings.router, models)}
        onSelect={(id) => {
          const router = pickedModel(id);
          if (router) save({ router });
        }}
      />
      <MenuRow
        title="Assistant model"
        subtitle="Answers with your Connectors, the web or files"
        value={modelName(settings.assistant.provider, settings.assistant.model, models)}
        sections={modelSections(settings.assistant, models)}
        onSelect={(id) => {
          const assistant = pickedModel(id);
          if (assistant) save({ assistant });
        }}
      />
      <MenuRow
        title="When no Project fits"
        subtitle={settings.whenUnsure === "ask" ? "The task waits in Needs you until you pick" : "Runs in the closest match; you can re-route it"}
        value={settings.whenUnsure === "ask" ? "Ask me" : "Best guess"}
        sections={[
          {
            items: [
              { id: "ask", title: "Ask me", checked: settings.whenUnsure === "ask" },
              { id: "guess", title: "Best guess", checked: settings.whenUnsure === "guess" },
            ],
          },
        ]}
        onSelect={(id) => save({ whenUnsure: id === "guess" ? "guess" : "ask" })}
      />
      <MenuRow
        title="Account"
        subtitle={settings.account === "least-used" ? "Spreads work and skips an account at its limit" : "Uses the account each Project already picked"}
        value={settings.account === "least-used" ? "Least used today" : "Project's account"}
        sections={[
          {
            items: [
              { id: "least-used", title: "Least used today", checked: settings.account === "least-used" },
              { id: "project", title: "Project's account", checked: settings.account === "project" },
            ],
          },
        ]}
        onSelect={(id) => save({ account: id === "project" ? "project" : "least-used" })}
      />
    </Group>
  );
}
