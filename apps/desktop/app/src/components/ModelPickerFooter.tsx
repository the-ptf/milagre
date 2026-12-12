import { FlashIcon, SecurityCheckIcon, Settings01Icon, Shield01Icon, ShieldAlertIcon, UserIcon } from "@hugeicons/core-free-icons";
import { PERMISSION_MODE_LABEL, permissionPresentation } from "@milagre/shared/model-copy";
import { providerName } from "@milagre/shared/providers";
import type { ModelProvider, PermissionMode } from "../model";
import { PERMISSION_MODES } from "../model";
import { bridgeForKey } from "../lib/computer-bridge";
import { requestAccountsSettings } from "../lib/documents-requests";
import { accountMenuOptions, useProjectAccounts } from "./ProjectAccountsSettings";
import { Icon } from "./primitives/Icon";
import { Select } from "./primitives/Select";

export const PERMISSION_ICONS = { shield: Shield01Icon, "security-check": SecurityCheckIcon, "shield-alert": ShieldAlertIcon } as const;

/** Fast, the picked provider's account and the permission mode, under the model list. */
export function ModelPickerFooter({
  scope,
  provider,
  fastMode,
  onFastModeChange,
  permissionMode,
  onPermissionModeChange,
}: {
  scope?: string;
  provider: ModelProvider;
  fastMode?: boolean;
  onFastModeChange?: (on: boolean) => void;
  permissionMode?: PermissionMode;
  onPermissionModeChange?: (mode: PermissionMode) => void;
}) {
  if (!onFastModeChange && !scope && !(permissionMode && onPermissionModeChange)) return null;
  return (
    <div data-permission-footer className="flex h-11 shrink-0 items-center gap-1 border-t border-line px-2">
      {onFastModeChange && (
        <button
          type="button"
          role="checkbox"
          aria-label="Fast mode"
          aria-checked={fastMode ?? false}
          onClick={() => onFastModeChange(!fastMode)}
          className={`flex h-7 shrink-0 items-center gap-1 rounded-chip px-1.5 text-12 font-medium transition-colors ${fastMode ? "bg-orange-tint text-orange-ink" : "text-ink-2 hover:bg-hover"}`}
        >
          <Icon icon={FlashIcon} size={14} className={fastMode ? "text-orange" : ""} />
          Fast
        </button>
      )}
      {scope && <AccountChip key={`${scope}:${provider}`} scope={scope} provider={provider} />}
      {permissionMode && onPermissionModeChange && (
        <span className="ml-auto flex shrink-0 pr-1.5">
          <Select
            label="Agent permissions"
            variant="text"
            compact
            align="end"
            side="above"
            width={220}
            value={permissionMode}
            triggerClassName={`font-medium ${permissionMode === "full" ? "text-orange-ink" : "text-ink-2"}`}
            options={PERMISSION_MODES.map((mode) => ({
              value: mode.id,
              label: mode.name,
              icon: (
                <span className={`flex shrink-0 ${mode.id === "full" ? "text-orange-ink" : "text-ink-2"}`}>
                  <Icon icon={PERMISSION_ICONS[permissionPresentation(mode.id).icon]} size={16} />
                </span>
              ),
              display: (
                <span className="flex items-center gap-1.5">
                  <Icon icon={PERMISSION_ICONS[permissionPresentation(mode.id).icon]} size={14} />
                  {PERMISSION_MODE_LABEL[mode.id]}
                </span>
              ),
            }))}
            onChange={onPermissionModeChange}
          />
        </span>
      )}
    </div>
  );
}

function AccountChip({ scope, provider }: { scope: string; provider: ModelProvider }) {
  const { shown, busy, error, load, act } = useProjectAccounts(scope);
  const group = shown?.providers.find((item) => item.provider === provider);
  if (error)
    return (
      <p role="alert" className="flex min-w-0 items-center gap-1 px-1.5 text-12 text-red-ink">
        <span className="truncate">{error}</span>
        <button type="button" className="shrink-0 underline" onClick={() => void load(true)}>
          Retry
        </button>
      </p>
    );
  if (!group) return null;
  const options = accountMenuOptions(group);
  const picked = options.find((option) => option.value === (group.accountId ?? "")) ?? options[0];
  return (
    <span data-model-account className="flex min-w-0 pl-1.5">
      <Select
        label={`${providerName(provider)} account`}
        variant="text"
        compact
        align="start"
        side="above"
        width={260}
        disabled={busy}
        value={group.accountId ?? ""}
        triggerClassName="font-medium text-ink-2"
        options={options.map((option) => ({
          ...option,
          display: (
            <span className="flex min-w-0 items-center gap-1.5">
              <Icon icon={UserIcon} size={14} className="shrink-0" />
              <span className="max-w-[132px] truncate">{picked?.label}</span>
            </span>
          ),
        }))}
        actions={[{ label: "Manage accounts…", icon: <Icon icon={Settings01Icon} size={16} />, onSelect: requestAccountsSettings }]}
        onChange={(id) => void act(() => bridgeForKey(scope).assignProjectAccount(scope, provider, id || null))}
      />
    </span>
  );
}
