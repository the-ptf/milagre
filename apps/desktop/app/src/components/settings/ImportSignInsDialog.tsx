import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { BrowserIcon } from "@hugeicons/core-free-icons";
import { SIGN_IN_IMPORT_DIALOG as COPY, signInSourceLabel, type SignInSource } from "@milagre/shared/browser-sign-ins";
import { ipcErrorMessage } from "@milagre/shared/result";
import { Button } from "../primitives/Button";
import { Dialog } from "../primitives/Dialog";
import { Icon } from "../primitives/Icon";
import { InlineError } from "../primitives/InlineError";
import { Select } from "../primitives/Select";

type Outcome = { from: string; sites: number; imported: number; failed: number; warning?: string };

/** Which Privacy & Security pane fixes an import error, by what the error tells the person to turn on. */
const settingsPane = (message: string) =>
  /Files & Folders/.test(message) ? "files-and-folders" : /Full Disk Access/.test(message) ? "full-disk-access" : null;

function BrowserLogo({ source }: { source: SignInSource | undefined }) {
  if (source?.icon) return <img src={source.icon} alt="" className="size-4 shrink-0" />;
  return <Icon icon={BrowserIcon} size={16} className="shrink-0 text-ink-3" />;
}

/**
 * Imports every sign-in of one browser profile on this computer into the Browser panel. It opens on the profile used
 * last, and reads nothing from it until Import: that is when macOS asks for the Keychain or for access to the browser.
 */
export function ImportSignInsDialog({ onClose, onImported }: { onClose: () => void; onImported: (outcome: Outcome) => void }) {
  const bridge = window.milagreBrowserPanel;
  const [sources, setSources] = useState<SignInSource[] | null>(null);
  const [sourceId, setSourceId] = useState("");
  const [error, setError] = useState("");
  const [readable, setReadable] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const source = sources?.find((entry) => entry.id === sourceId);
  const pane = settingsPane(error);
  const picked = useRef(sourceId);
  useEffect(() => {
    picked.current = sourceId;
  }, [sourceId]);

  const load = useCallback(
    () =>
      bridge?.importSources?.().then(
        (list) => {
          setSources(list);
          setSourceId((current) => (list.some((entry) => entry.id === current) ? current : (list[0]?.id ?? "")));
          return list;
        },
        (failure) => {
          setSources([]);
          setError(ipcErrorMessage(failure));
          return null;
        },
      ),
    [bridge],
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (pane !== "files-and-folders" || !source) return;
    const { id: selected, browser, blocked } = source;
    const check = () =>
      void load()?.then((list) => {
        if (!list || picked.current !== selected) return;
        if (!blocked) return setError("");
        const opened = list.find((entry) => entry.browser === browser && !entry.blocked);
        if (!opened) return;
        setSourceId(opened.id);
        setError("");
        setReadable(COPY.readable(browser));
      });
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [pane, source, load]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!sourceId || busy) return;
    setBusy(true);
    setError("");
    setReadable("");
    bridge?.importSessions?.({ source: sourceId }).then(
      (result) => {
        setOutcome(result);
        setBusy(false);
        onImported(result);
      },
      (failure) => {
        setError(ipcErrorMessage(failure));
        setBusy(false);
      },
    );
  };

  if (outcome)
    return (
      <Dialog
        data-import-sign-ins="result"
        title={COPY.result}
        onClose={onClose}
        actions={<Button onClick={onClose}>{COPY.done}</Button>}
        className="mt-3 grid gap-2"
      >
        <p data-import-sign-ins-outcome className="text-13 text-ink-2">
          {COPY.resultLine(outcome.sites, outcome.from)}
        </p>
        {outcome.warning && (
          <InlineError size={12} data-import-sign-ins-warning>
            {outcome.warning}
          </InlineError>
        )}
        {outcome.failed > 0 && <p className="text-12 text-ink-3">{COPY.failedLine(outcome.failed)}</p>}
      </Dialog>
    );

  const unlock = source?.prompt === "keychain" ? ` ${COPY.keychain(source.browser)}` : source?.kind === "safari" ? ` ${COPY.safari}` : "";
  return (
    <Dialog
      as="form"
      data-import-sign-ins="pick"
      title={COPY.title}
      width={480}
      onSubmit={submit}
      onClose={onClose}
      footer="bar"
      footerStart={
        pane && (
          <Button variant="secondary" data-import-sign-ins-settings onClick={() => void bridge?.openPrivacySettings?.(pane)}>
            {COPY.openSettings}
          </Button>
        )
      }
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {COPY.cancel}
          </Button>
          <Button type="submit" data-import-sign-ins-submit disabled={!source || busy}>
            {busy ? COPY.importing : COPY.action}
          </Button>
        </>
      }
      className="mt-3 grid gap-3"
    >
      {sources && !sources.length && !error ? (
        <p className="py-4 text-center text-13 text-ink-3">{COPY.noSources}</p>
      ) : (
        <>
          <div className="flex items-center gap-3">
            <span className="shrink-0 text-13 text-ink">{COPY.from}</span>
            <Select
              label={COPY.from}
              value={sourceId}
              width={360}
              disabled={!sources?.length || busy}
              triggerClassName="min-w-0 flex-1"
              onChange={(id) => {
                setSourceId(id);
                setError("");
                setReadable("");
              }}
              options={(sources ?? []).map((entry) => ({
                value: entry.id,
                label: signInSourceLabel(entry),
                icon: <BrowserLogo source={entry} />,
                trailing: entry.lastUsed ? COPY.lastUsed : undefined,
                display: (
                  <span className="min-w-0 flex-1 truncate text-left">
                    {signInSourceLabel(entry)}
                    {entry.lastUsed && <span className="text-ink-3"> · {COPY.lastUsed}</span>}
                  </span>
                ),
              }))}
            />
          </div>
          {!sources ? (
            <p className="text-12 text-ink-3">{COPY.loading}</p>
          ) : (
            <div data-import-sign-ins-note className="grid gap-1 text-12 text-ink-3">
              <p className="text-ink-2">{COPY.whole}</p>
              <p>
                {COPY.stays}
                {unlock}
              </p>
            </div>
          )}
          {readable && <p className="text-12 text-green-ink">{readable}</p>}
          {error && (
            <InlineError size={12} data-import-sign-ins-error>
              {error}
            </InlineError>
          )}
        </>
      )}
    </Dialog>
  );
}
