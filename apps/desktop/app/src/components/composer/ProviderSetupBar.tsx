import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import { providerCapabilities } from "@milagre/shared/provider-capabilities";
import { cliName, providerSetup } from "@milagre/shared/providers";
import type { AgentCliStatus, ModelProvider } from "../../model";
import { messageParts } from "../../lib/cli-status";
import { Button } from "../primitives/Button";
import { Icon } from "../primitives/Icon";

/**
 * The card above the composer when the selected provider can't run here. Nothing in a read-only Chat, while previewing a checkpoint, while the prompt
 * is answering the agent's question, or without a way to open Settings › Accounts.
 */
export function ProviderSetupBar({
  provider,
  cliStatus,
  onOpenAccounts,
  onCheckAgain,
  onInstall,
  installing,
  readOnly,
  previewing,
  asking,
  inPicker,
}: {
  provider: ModelProvider;
  cliStatus: AgentCliStatus | null;
  onOpenAccounts?: () => void;
  onCheckAgain?: () => void;
  onInstall?: (provider: ModelProvider) => void;
  installing?: boolean;
  readOnly?: boolean;
  previewing?: boolean;
  asking?: boolean;
  inPicker?: boolean;
}) {
  const setup = readOnly || previewing || asking || !onOpenAccounts ? null : providerSetup(provider, cliStatus);
  if (!setup) return null;
  const install = setup.state === "missing" && providerCapabilities(provider).managedInstall && onInstall;
  return (
    <div
      data-provider-setup={setup.state}
      role="status"
      className={`mb-2 grid w-full items-start gap-x-2 gap-y-1.5 rounded-card border border-line bg-surface px-3 py-2 text-13 shadow-xs ${inPicker ? "grid-cols-[auto_1fr]" : "grid-cols-[auto_1fr_auto]"}`}
    >
      <Icon icon={AlertCircleIcon} size={16} className="mt-px shrink-0 text-orange-ink" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="font-medium text-ink">{setup.title}</p>
        <p className="text-12 leading-snug text-ink-3">
          {messageParts(setup.detail).map((part, index) =>
            part.code ? (
              <code key={index} className="rounded-chip bg-inset px-1 py-px font-mono text-11 text-ink">
                {part.text}
              </code>
            ) : (
              part.text
            ),
          )}
        </p>
      </div>
      <div className={`flex items-center gap-1 self-center ${inPicker ? "col-start-2" : ""}`}>
        {onCheckAgain && (
          <Button variant="quiet" size={28} data-provider-setup-check onClick={onCheckAgain}>
            Check again
          </Button>
        )}
        {setup.accounts && (
          <Button size={28} data-provider-setup-accounts onClick={onOpenAccounts}>
            Set up account
          </Button>
        )}
        {install && (
          <Button size={28} data-provider-setup-install disabled={installing} onClick={() => onInstall(provider)}>
            {installing ? "Installing…" : `Install ${cliName(provider)}`}
          </Button>
        )}
      </div>
    </div>
  );
}
