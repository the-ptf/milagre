import { useEffect, useMemo, useState, type FormEvent } from "react";
import { MAX_SIGN_IN_IMPORT_SITES, SIGN_IN_IMPORT_DIALOG as COPY } from "@milagre/shared/browser-sign-ins";
import { ipcErrorMessage } from "@milagre/shared/result";
import { Button } from "../primitives/Button";
import { Checkbox } from "../primitives/Checkbox";
import { Dialog } from "../primitives/Dialog";
import { Input } from "../primitives/Field";
import { InlineError } from "../primitives/InlineError";
import { ScrollArea } from "../primitives/ScrollArea";
import { Select } from "../primitives/Select";

type Panel = NonNullable<Window["milagreBrowserPanel"]>;
type Source = Awaited<ReturnType<NonNullable<Panel["importSources"]>>>[number];
type Site = { site: string; cookies: number };
type Outcome = { site: string; imported: number; failed: number }[];

const sourceLabel = (source: Source) => (source.kind === "safari" ? source.browser : `${source.browser} · ${source.profile}`);
const needsDiskAccess = (message: string) => /Full Disk Access/i.test(message);

export function ImportSignInsDialog({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const bridge = window.milagreBrowserPanel;
  const [sources, setSources] = useState<Source[] | null>(null);
  const [sourceId, setSourceId] = useState("");
  const [sites, setSites] = useState<Site[] | null>(null);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const source = sources?.find((entry) => entry.id === sourceId);

  useEffect(() => {
    let live = true;
    bridge?.importSources?.().then(
      (list) => {
        if (!live) return;
        setSources(list);
        setSourceId(list[0]?.id ?? "");
      },
      (failure) => live && (setSources([]), setError(ipcErrorMessage(failure))),
    );
    return () => {
      live = false;
    };
  }, [bridge]);

  useEffect(() => {
    if (!sourceId) return;
    let live = true;
    setSites(null);
    setPicked(new Set());
    setQuery("");
    setError("");
    bridge?.importSites?.(sourceId).then(
      (list) => live && setSites(list),
      (failure) => live && (setSites([]), setError(ipcErrorMessage(failure))),
    );
    return () => {
      live = false;
    };
  }, [bridge, sourceId]);

  const shown = useMemo(() => {
    const words = query.trim().toLowerCase();
    return (sites ?? []).filter((entry) => entry.site.toLowerCase().includes(words));
  }, [sites, query]);
  const count = picked.size;
  const ready = count > 0 && count <= MAX_SIGN_IN_IMPORT_SITES && !busy;

  const toggle = (site: string, on: boolean) =>
    setPicked((current) => {
      const next = new Set(current);
      if (on) next.add(site);
      else next.delete(site);
      return next;
    });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready || !sourceId) return;
    setBusy(true);
    setError("");
    bridge?.importSessions?.({ source: sourceId, sites: [...picked] }).then(
      (result) => {
        setOutcome(result.sites);
        setBusy(false);
        onImported();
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
        width={480}
        onClose={onClose}
        actions={<Button onClick={onClose}>{COPY.done}</Button>}
        className="mt-3"
      >
        <ScrollArea as="ul" className="max-h-[320px] divide-y divide-line rounded-card border border-line">
          {outcome.map((entry) => (
            <li key={entry.site} data-import-result={entry.site} className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="min-w-0 truncate text-13 text-ink">{entry.site}</span>
              <span className={`shrink-0 text-12 ${entry.failed ? "text-red-ink" : "text-ink-3"}`}>
                {entry.failed ? COPY.failed(entry.failed) : COPY.imported(entry.imported)}
                {entry.failed && entry.imported ? ` · ${COPY.imported(entry.imported)}` : ""}
              </span>
            </li>
          ))}
        </ScrollArea>
      </Dialog>
    );

  return (
    <Dialog
      as="form"
      data-import-sign-ins="pick"
      title={COPY.title}
      width={520}
      footer="bar"
      onSubmit={submit}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {COPY.cancel}
          </Button>
          <Button type="submit" data-import-sign-ins-submit disabled={!ready}>
            {busy ? COPY.importing : COPY.action(count)}
          </Button>
        </>
      }
      className="mt-3 grid gap-3"
    >
      {sources && !sources.length && !error ? (
        <p className="py-4 text-center text-13 text-ink-3">{COPY.noSources}</p>
      ) : (
        <>
          <div className="flex items-center justify-between gap-3">
            <span className="text-12 font-medium text-ink-2">{COPY.profile}</span>
            <Select
              label={COPY.profile}
              value={sourceId}
              width={280}
              disabled={!sources?.length}
              onChange={setSourceId}
              options={(sources ?? []).map((entry) => ({ value: entry.id, label: sourceLabel(entry) }))}
            />
          </div>
          {source?.prompt === "keychain" && <p className="text-12 text-ink-3">{COPY.keychain(source.browser)}</p>}
          <div className="flex items-center gap-3">
            <Input
              size={32}
              type="search"
              aria-label={COPY.search}
              placeholder={COPY.search}
              value={query}
              disabled={!sites?.length}
              onChange={(event) => setQuery(event.target.value)}
            />
            <span data-import-sign-ins-count className="shrink-0 text-12 tabular-nums text-ink-3">
              {COPY.picked(count)}
            </span>
          </div>
          <SiteList sites={sites} shown={shown} picked={picked} onToggle={toggle} />
          {count > MAX_SIGN_IN_IMPORT_SITES && <InlineError size={12}>{COPY.tooMany(MAX_SIGN_IN_IMPORT_SITES)}</InlineError>}
          {error &&
            (needsDiskAccess(error) ? (
              <div data-import-sign-ins-disk className="flex items-center gap-3 rounded-card bg-hover p-3">
                <p className="min-w-0 flex-1 text-12 text-ink-2">{COPY.fullDiskAccess}</p>
                <Button variant="secondary" size={28} onClick={() => void bridge?.openFullDiskAccess?.()}>
                  {COPY.openPrivacy}
                </Button>
              </div>
            ) : (
              <InlineError size={12}>{error}</InlineError>
            ))}
        </>
      )}
    </Dialog>
  );
}

function SiteList({
  sites,
  shown,
  picked,
  onToggle,
}: {
  sites: Site[] | null;
  shown: Site[];
  picked: Set<string>;
  onToggle: (site: string, on: boolean) => void;
}) {
  if (!sites) return <p className="py-6 text-center text-13 text-ink-3">{COPY.loading}</p>;
  if (!sites.length) return null;
  if (!shown.length) return <p className="py-6 text-center text-13 text-ink-3">{COPY.noMatch}</p>;
  return (
    <ScrollArea as="ul" aria-label={COPY.title} className="max-h-[280px] rounded-card border border-line">
      {shown.map((entry) => (
        <li key={entry.site}>
          <label data-import-site={entry.site} className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-hover">
            <Checkbox checked={picked.has(entry.site)} onCheckedChange={(on) => onToggle(entry.site, on)} />
            <span className="min-w-0 flex-1 truncate text-13 text-ink">{entry.site}</span>
            <span className="shrink-0 text-12 tabular-nums text-ink-3">{COPY.cookies(entry.cookies)}</span>
          </label>
        </li>
      ))}
    </ScrollArea>
  );
}
