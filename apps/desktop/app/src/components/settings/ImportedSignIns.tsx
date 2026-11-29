import { useCallback, useEffect, useState } from "react";
import {
  IMPORTED_TITLE,
  SIGN_IN_IMPORT_BUTTON,
  SIGN_IN_IMPORT_INTRO,
  SIGN_IN_IMPORT_ROW,
  SIGN_OUT,
  forgetImportedConfirm,
  importedLine,
  type ImportedSite,
} from "@milagre/shared/browser-sign-ins";
import { ipcErrorMessage } from "@milagre/shared/result";
import { Button } from "../primitives/Button";
import { Dialog } from "../primitives/Dialog";
import { InlineError } from "../primitives/InlineError";
import { Group, Row } from "./SettingsGroup";
import { ImportSignInsDialog } from "./ImportSignInsDialog";

export function ImportedSignIns() {
  const [list, setList] = useState<ImportedSite[]>([]);
  const [importing, setImporting] = useState(false);
  const [forgetting, setForgetting] = useState<string | null>(null);
  const [now] = useState(() => Date.now());
  const refresh = useCallback(() => {
    window.milagreBrowserPanel?.importedSites?.().then(setList, () => {});
  }, []);
  useEffect(refresh, [refresh]);
  return (
    <>
      <Group title={IMPORTED_TITLE}>
        <Row label={SIGN_IN_IMPORT_ROW} description={SIGN_IN_IMPORT_INTRO}>
          <Button size={28} variant="secondary" data-import-sign-ins-open onClick={() => setImporting(true)}>
            {SIGN_IN_IMPORT_BUTTON}
          </Button>
        </Row>
        {list.map((item) => (
          <Row key={item.site} label={item.site} description={importedLine(item, now)}>
            <Button size={28} variant="secondary" data-forget-imported={item.site} onClick={() => setForgetting(item.site)}>
              {SIGN_OUT}
            </Button>
          </Row>
        ))}
      </Group>
      {importing && <ImportSignInsDialog onClose={() => setImporting(false)} onImported={refresh} />}
      {forgetting && <ForgetDialog site={forgetting} onClose={() => setForgetting(null)} onForgotten={refresh} />}
    </>
  );
}

function ForgetDialog({ site, onClose, onForgotten }: { site: string; onClose: () => void; onForgotten: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function forget() {
    setBusy(true);
    setError("");
    try {
      await window.milagreBrowserPanel?.forgetImported?.(site);
      onForgotten();
      onClose();
    } catch (failure) {
      setError(ipcErrorMessage(failure));
      setBusy(false);
    }
  }
  return (
    <Dialog
      role="alertdialog"
      data-import-sign-ins="forget"
      title={SIGN_OUT}
      description={forgetImportedConfirm(site)}
      width={420}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" data-forget-imported-confirm disabled={busy} onClick={() => void forget()}>
            {SIGN_OUT}
          </Button>
        </>
      }
    >
      <InlineError size={12} className="mt-3">
        {error}
      </InlineError>
    </Dialog>
  );
}
