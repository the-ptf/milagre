import { useState } from "react";
import { TERMINAL_SIGN_IN, managedProvider, terminalRows } from "@milagre/shared/account-list";
import type { AccountsSnapshot, ModelProvider } from "@milagre/shared/model";
import { providerName } from "@milagre/shared/providers";
import type { MilagreBridge } from "../../electron";
import { AntigravityInstall } from "../AccountsSettings";
import { ProviderLogo } from "../ProviderLogo";
import { Button } from "../primitives/Button";
import { Dialog } from "../primitives/Dialog";
import { FIELD, FIELD_LABEL } from "../primitives/Field";
import { InlineError } from "../primitives/InlineError";
import { PickerPanel, PickerRow } from "../primitives/Picker";
import { TerminalHowTo } from "./TerminalSignIn";

function trailing(snapshot: AccountsSnapshot, provider: ModelProvider) {
  const group = snapshot.providers.find((entry) => entry.provider === provider)!;
  if (managedProvider(group)) {
    if (group.installed === false) return "Milagre installs it";
    const count = group.accounts.length;
    return `Browser sign-in · ${count} ${count === 1 ? "account" : "accounts"}`;
  }
  const row = terminalRows(snapshot).find((entry) => entry.provider === provider);
  const command = TERMINAL_SIGN_IN[provider];
  if (row && !row.installed) return "Not installed";
  return [row?.tone === "ready" ? "Signed in" : null, command].filter(Boolean).join(" · ");
}

export function AddAccountDialog({
  snapshot,
  bridge,
  computerLabel,
  remote,
  busy,
  error,
  checking,
  onCheck,
  onAdd,
  onClose,
}: {
  snapshot: AccountsSnapshot;
  bridge: MilagreBridge;
  computerLabel: string;
  remote: string | null;
  busy: boolean;
  error: string;
  checking: boolean;
  onCheck: () => void;
  onAdd: (provider: ModelProvider, label: string) => void;
  onClose: () => void;
}) {
  const providers = snapshot.providers.map((group) => group.provider);
  const [label, setLabel] = useState("");
  const [query, setQuery] = useState("");
  const [provider, setProvider] = useState<ModelProvider>(
    () => snapshot.providers.find((group) => managedProvider(group) && group.installed !== false)?.provider ?? providers[0]!,
  );
  const group = snapshot.providers.find((entry) => entry.provider === provider)!;
  const managed = managedProvider(group);
  const ready = managed && group.installed !== false;
  const shown = providers.filter((entry) => providerName(entry).toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <Dialog
      as="form"
      width={480}
      title="Add account"
      description={`Milagre makes a separate profile on ${computerLabel}, so this sign-in never touches your terminal's.`}
      data-add-account
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && label.trim()) onAdd(provider, label.trim());
      }}
      actions={
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || !ready || !label.trim()}>
            Continue to sign in
          </Button>
        </>
      }
    >
      <div className="mt-4 grid gap-4">
        <label className={`grid gap-1 ${FIELD_LABEL}`}>
          Name
          <input
            autoFocus
            required
            maxLength={80}
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            placeholder="Personal or work"
            className={FIELD}
          />
        </label>
        <div className="grid gap-1">
          <span className={FIELD_LABEL}>Provider</span>
          <PickerPanel inline query={query} onQueryChange={setQuery} placeholder="Search providers" emptyLabel="No provider matches." isEmpty={!shown.length}>
            {shown.map((entry) => (
              <PickerRow
                key={entry}
                data-add-provider={entry}
                icon={<ProviderLogo provider={entry} size={16} />}
                label={providerName(entry)}
                trailing={trailing(snapshot, entry)}
                selected={entry === provider}
                onClick={() => setProvider(entry)}
              />
            ))}
          </PickerPanel>
        </div>
        {!managed && (
          <div className="grid gap-2" data-add-terminal={provider}>
            <p className="text-12 text-ink-3">
              Milagre can't add {providerName(provider)} accounts. It uses the one its CLI is signed in to on {computerLabel}.
            </p>
            <TerminalHowTo provider={provider} snapshot={snapshot} computerLabel={computerLabel} checking={checking} onCheck={onCheck} />
          </div>
        )}
        {managed && group.installed === false && <AntigravityInstall bridge={bridge} remote={remote} onInstalled={onCheck} />}
        {ready && (
          <p className="text-12 text-ink-3">
            {remote
              ? `Sign-in opens in ${remote}'s browser, with a link and code you can use here.`
              : "Sign-in opens in your browser. Choose the account you want to add."}
          </p>
        )}
        <InlineError size={12}>{error}</InlineError>
      </div>
    </Dialog>
  );
}
