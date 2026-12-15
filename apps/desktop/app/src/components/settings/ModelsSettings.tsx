import { permissionPresentation } from "@milagre/shared/model-copy";
import { ContextSettings } from "../ContextSettings";
import { PERMISSION_ICONS } from "../ModelPicker";
import { PROVIDERS, providerName } from "@milagre/shared/providers";
import { PERMISSION_MODES } from "../../model";
import { capabilityFor, type ModelCapabilities, type ModelOption, type PermissionMode } from "../../model";
import { providerForId, resolveModel } from "../../lib/models";
import { updateSettings, useSettings } from "../../lib/settings";
import { newChatEffortLabel } from "../../lib/use-composer-preferences";
import type { ClaudeReplies } from "../../lib/settings";
import { Select } from "../primitives/Select";
import { Group, Row } from "./SettingsGroup";
import { ProviderLogo } from "../ProviderLogo";
import { Icon, ChoiceGroup } from "./settings-parts";

/** What new Chats start with and how agents write and compact: defaults, context, replies. */
export type NewChatScope = { capabilities: ModelCapabilities | null; key: string };

export function ModelsSettings({ models, newChat }: { models: ModelOption[]; newChat: NewChatScope }) {
  const settings = useSettings();
  const defaultModel = resolveModel(models, settings.defaultModelId, providerForId(settings.defaultModelId));
  const effortLabel = newChatEffortLabel(capabilityFor(defaultModel, newChat.capabilities), newChat.key);
  return (
    <>
      <Group title="New chats">
        <Row label="Default model" description="Used for new chats; remembers your last selection">
          <Select
            label="Default model"
            width={280}
            value={defaultModel.id}
            onChange={(defaultModelId) => updateSettings({ defaultModelId })}
            options={PROVIDERS.flatMap((provider) =>
              models
                .filter((model) => model.provider === provider)
                .map((model) => ({
                  value: model.id,
                  label: model.name,
                  icon: <ProviderLogo provider={provider} size={14} />,
                  group: providerName(provider),
                  ...(model.id === defaultModel.id && effortLabel
                    ? {
                        display: (
                          <span data-default-model-label className="flex min-w-0 flex-1 items-center gap-1 text-left">
                            <span className="min-w-0 truncate">{model.name}</span>
                            <span data-effort-label className="flex shrink-0 items-center gap-1">
                              <span className="text-ink-3">·</span>
                              {effortLabel}
                            </span>
                          </span>
                        ),
                      }
                    : {}),
                })),
            )}
          />
        </Row>
        <Row label="Default permission" description="Used for new chats; remembers your last selection">
          <Select<PermissionMode>
            label="Default permission"
            width={340}
            value={settings.defaultPermissionMode}
            onChange={(defaultPermissionMode) => updateSettings({ defaultPermissionMode })}
            options={PERMISSION_MODES.map((mode) => ({
              value: mode.id,
              label: mode.name,
              description: mode.description,
              icon: (
                <span className={`flex shrink-0 ${mode.id === "full" ? "text-orange-ink" : "text-ink-2"}`}>
                  <Icon icon={PERMISSION_ICONS[permissionPresentation(mode.id).icon]} size={14} />
                </span>
              ),
            }))}
          />
        </Row>
      </Group>
      <ChoiceGroup title="Context">
        <ContextSettings />
      </ChoiceGroup>
      <Group title="Replies">
        <Row label="Claude replies">
          <Select<ClaudeReplies>
            label="Claude replies"
            value={settings.claudeReplies}
            onChange={(claudeReplies) => updateSettings({ claudeReplies })}
            options={[
              { value: "concise", label: "Concise" },
              { value: "normal", label: "Normal" },
            ]}
          />
        </Row>
      </Group>
    </>
  );
}
