import { useState } from "react";
import { accountName } from "@milagre/shared/account-list";
import type { AccountsSnapshot, ModelProvider, ProviderAccount } from "@milagre/shared/model";
import { ipcErrorMessage } from "@milagre/shared/result";
import type { MilagreBridge } from "../../electron";
import { Button } from "../primitives/Button";
import { Dialog } from "../primitives/Dialog";
import { FIELD_LABEL, Input } from "../primitives/Field";
import { InlineError } from "../primitives/InlineError";

export function RenameAccountDialog({
  provider,
  account,
  bridge,
  onSaved,
  onClose,
}: {
  provider: ModelProvider;
  account: ProviderAccount;
  bridge: MilagreBridge;
  onSaved: (next: AccountsSnapshot) => void;
  onClose: () => void;
}) {
  const initial = accountName(provider, account);
  const builtIn = account.id === "default" ? accountName(provider, { ...account, renamed: undefined }) : null;
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trimmed = name.trim();
  const canSave = trimmed !== initial && (Boolean(trimmed) || (builtIn !== null && account.renamed === true));
  const save = async () => {
    if (!canSave || busy) return;
    setBusy(true);
    setError("");
    try {
      onSaved(await bridge.renameAccount(provider, account.id, trimmed));
      onClose();
    } catch (reason) {
      setError(ipcErrorMessage(reason));
      setBusy(false);
    }
  };
  return (
    <Dialog
      as="form"
      width={400}
      title="Rename account"
      description="The name shows only in Milagre. The account and its sign-in stay the same."
      data-rename-account
      onClose={busy ? undefined : onClose}
      onSubmit={() => void save()}
      actions={
        <>
          <Button variant="ghost" type="button" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" data-rename-account-save disabled={!canSave || busy}>
            {busy ? "Saving…" : "Save"}
          </Button>
        </>
      }
    >
      <label className="mt-4 flex flex-col gap-1.5">
        <span className={FIELD_LABEL}>Name</span>
        <Input
          data-rename-account-name
          autoFocus
          maxLength={80}
          value={name}
          disabled={busy}
          placeholder={builtIn ?? undefined}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      {builtIn !== null && <p className="mt-2 text-12 text-ink-3">Leave it empty to go back to {builtIn}.</p>}
      <InlineError size={12} className="mt-3">
        {error}
      </InlineError>
    </Dialog>
  );
}
