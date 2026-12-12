import { requestAccountsSettings } from "../lib/documents-requests";
import { cliName, providerName } from "@milagre/shared/providers";
import { providerCapabilities } from "@milagre/shared/provider-capabilities";
import type { AgentCliStatus, ModelProvider } from "../model";
import { ProviderSetupBar } from "./composer/ProviderSetupBar";
import { cliNotice, messageParts } from "../lib/cli-status";

export type PickerCliActions = {
  onCheckAgain: () => void;
  onUpdateCli?: (provider: ModelProvider) => void;
  updatingCli?: ModelProvider | null;
};

/** Why a provider can't run here (missing, outdated or broken CLI), with Install or Update when Milagre can do it. */
export function ProviderCliNotice({
  provider,
  cliStatus,
  onDismiss,
  onCheckAgain,
  onUpdateCli,
  updatingCli,
}: PickerCliActions & {
  provider: ModelProvider;
  cliStatus: AgentCliStatus | null;
  onDismiss?: () => void;
}) {
  if (cliStatus?.[provider]?.state === "logged-out")
    return (
      <ProviderSetupBar
        inPicker
        provider={provider}
        cliStatus={cliStatus}
        onOpenAccounts={() => {
          onDismiss?.();
          requestAccountsSettings();
        }}
        onCheckAgain={onCheckAgain}
      />
    );
  const providerNotice = cliNotice(cliStatus?.[provider]);
  if (!providerNotice) return null;
  return (
    <div role="status" className="mx-1 mb-1 flex flex-col gap-2 rounded-control bg-inset px-2.5 py-2 text-12 text-ink-2">
      <p className="leading-snug">
        {messageParts(providerNotice).map((part, index) =>
          part.code ? (
            <code key={index} className="rounded-chip bg-surface px-1 py-px font-mono text-11 text-ink">
              {part.text}
            </code>
          ) : (
            part.text
          ),
        )}
      </p>
      {onUpdateCli &&
        (cliStatus?.[provider]?.state === "outdated" ||
          (providerCapabilities(provider).managedInstall && ["missing", "broken"].includes(cliStatus?.[provider]?.state ?? ""))) && (
          <div className="flex items-center justify-end pt-0.5">
            <button
              type="button"
              disabled={updatingCli === provider}
              onClick={() => onUpdateCli(provider)}
              className="flex items-center gap-1.5 rounded-chip border border-line bg-surface px-2.5 py-1 text-12 font-semibold text-ink shadow-xs transition-colors hover:bg-hover active:scale-[0.98] disabled:opacity-50"
            >
              {updatingCli === provider ? (
                <>
                  <span className="size-3 animate-spin rounded-full border-2 border-ink border-t-transparent" />
                  <span>{cliStatus?.[provider]?.state === "outdated" ? "Updating…" : "Installing…"}</span>
                </>
              ) : (
                <span>
                  {cliStatus?.[provider]?.state === "outdated" ? "Update" : cliStatus?.[provider]?.state === "broken" ? "Reinstall" : "Install"}{" "}
                  {provider === "antigravity" ? cliName(provider) : providerName(provider)}
                </span>
              )}
            </button>
          </div>
        )}
    </div>
  );
}
