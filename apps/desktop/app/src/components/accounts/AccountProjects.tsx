import { useState } from "react";
import { BubbleChatIcon, Link04Icon } from "@hugeicons/core-free-icons";
import { type AccountAssignment, projectChoices, toggleTarget } from "@milagre/shared/account-list";
import type { AccountsSnapshot, ModelProvider, ProjectAccountScope } from "@milagre/shared/model";
import { providerName } from "@milagre/shared/providers";
import { ipcErrorMessage } from "@milagre/shared/result";
import { bridgeForKey } from "../../lib/computer-bridge";
import { Icon } from "../primitives/Icon";
import { InlineError } from "../primitives/InlineError";
import { PickerPanel, PickerRow } from "../primitives/Picker";
import { ProjectAvatar } from "../primitives/ProjectAvatar";
import { DetailRow } from "./account-parts";

function ScopeIcon({ scope }: { scope: ProjectAccountScope }) {
  if (scope.kind === "project" && !scope.chatsHome) return <ProjectAvatar name={scope.name} size={16} />;
  return (
    <span className="flex size-4 items-center justify-center rounded-inline bg-ink text-on-ink">
      <Icon icon={scope.chatsHome ? BubbleChatIcon : Link04Icon} size={12} />
    </span>
  );
}

export function AccountProjects({
  provider,
  accountId,
  snapshot,
  scopes,
  scopesError,
  onChanged,
}: {
  provider: ModelProvider;
  accountId: string;
  snapshot: AccountsSnapshot | null;
  scopes: ProjectAccountScope[] | null;
  scopesError: string;
  onChanged: (assignment: AccountAssignment) => Promise<void>;
}) {
  const [query, setQuery] = useState("");
  const [warnings, setWarnings] = useState<Record<string, string | undefined>>({});
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");
  const defaultId = snapshot?.providers.find((group) => group.provider === provider)?.selectedId ?? "default";
  const isDefault = defaultId === accountId;
  const { choices, on, total } = projectChoices(scopes ?? [], provider, accountId, snapshot, query);
  const name = providerName(provider);
  const summary = scopes
    ? `${on} of ${total} run ${name} on this account.${isDefault ? " New Projects use it too." : " Ticked ones come first."}`
    : scopesError || "Checking Projects…";
  return (
    <DetailRow label="Projects" description={summary} stacked>
      <PickerPanel
        query={query}
        onQueryChange={setQuery}
        placeholder={`Search ${total} Projects and Links`}
        emptyLabel={scopes?.length ? "No Project or Link matches." : "No Projects yet."}
        isEmpty={!choices.length}
        inline
        listClassName=""
      >
        {choices.map((choice) => (
          <PickerRow
            key={choice.scope.key}
            data-account-project={choice.scope.key}
            icon={<ScopeIcon scope={choice.scope} />}
            label={choice.scope.name}
            meta={choice.cli ? "CLI login" : (choice.elsewhere ?? undefined)}
            metaTone={choice.cli ? "accent" : "muted"}
            selected={choice.on}
            disabled={pending !== null || (choice.on && isDefault)}
            onClick={() => {
              const target = toggleTarget(choice, accountId, defaultId);
              if (target === undefined) return;
              setPending(choice.scope.key);
              setError("");
              void bridgeForKey(choice.scope.key)
                .assignProjectAccount(choice.scope.key, provider, target)
                .then((value) => {
                  setWarnings((previous) => ({ ...previous, [choice.scope.key]: value.cleanupWarning }));
                  return onChanged({ key: choice.scope.key, provider, result: value });
                })
                .catch((reason: unknown) => setError(ipcErrorMessage(reason)))
                .finally(() => setPending(null));
            }}
          />
        ))}
      </PickerPanel>
      {scopes?.map((scope) => {
        const warning = scope.cleanupWarnings ? scope.cleanupWarnings[provider] : warnings[scope.key];
        return (
          warning && (
            <InlineError key={scope.key} size={12} className="mt-2">
              {scope.name} · {warning}
            </InlineError>
          )
        );
      })}
      <InlineError size={12} className="mt-2">
        {error}
      </InlineError>
    </DetailRow>
  );
}
