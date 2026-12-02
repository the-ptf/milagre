import { useCallback, useEffect, useMemo, useState } from "react";
import { FolderSearchIcon } from "@hugeicons/core-free-icons";
import { formatDisk } from "@milagre/shared/computer-resources";
import { ipcErrorMessage } from "@milagre/shared/result";
import type { DiskCheck, DiskItem } from "../../computers-bridge";
import type { MilagreBridge } from "../../electron";
import { buttonClass, IconButton } from "../primitives/Button";
import { Checkbox } from "../primitives/Checkbox";
import { Group } from "../settings/SettingsGroup";

type Bridge = Pick<MilagreBridge, "checkComputerDisk" | "cleanComputerDisk" | "undoComputerDisk" | "revealComputerDisk">;
const COLUMNS = "grid grid-cols-[20px_minmax(0,1fr)_72px_32px] items-center gap-3 px-4";
const GROUPS = [
  { group: "safe", title: "Comes back on its own", hint: "Deleted" },
  { group: "review", title: "Review first", hint: "Moved to Trash" },
] as const;

const ago = (at: number | null, now: number) => {
  if (at === null) return "never";
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  return minutes < 1 ? "just now" : minutes < 60 ? `${minutes} min ago` : `${Math.round(minutes / 60)} h ago`;
};

/** Settings › a computer › Using disk (Milagre Clean). Rules decide what is offered; nothing is removed unless it is checked here. */
export function UsingDisk({
  bridge,
  freeBytes,
  here,
  onChange,
}: {
  bridge: Bridge;
  freeBytes: number | null;
  here: boolean;
  onChange?: (check: DiskCheck) => void;
}) {
  const [check, setCheck] = useState<DiskCheck | null>(null);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; undo?: string[] } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const show = useCallback(
    (next: DiskCheck) => {
      setCheck(next);
      setNow(Date.now());
      setPicked(Object.fromEntries(next.items.map((item) => [item.id, item.on && !item.lock])));
      onChange?.(next);
    },
    [onChange],
  );
  const run = useCallback((work: Promise<DiskCheck>) => work.then(show, (error) => setNotice({ text: ipcErrorMessage(error) })), [show]);
  useEffect(() => {
    void run(bridge.checkComputerDisk());
  }, [bridge, run]);
  const items = check?.items ?? [];
  const chosen = useMemo(() => items.filter((item) => picked[item.id] && !item.lock), [items, picked]);
  const bytes = chosen.reduce((sum, item) => sum + item.bytes, 0);
  const trash = chosen.filter((item) => item.group === "review").length;
  const deleted = chosen.filter((item) => item.group === "safe").reduce((sum, item) => sum + item.bytes, 0);

  async function clean() {
    setBusy(true);
    try {
      const result = await bridge.cleanComputerDisk({ ids: chosen.map((item) => item.id) });
      show(result);
      const moved = result.results.filter((entry) => entry.trashed).map((entry) => entry.id);
      setNotice({
        text: `Freed ${formatDisk(result.freed)}.${moved.length ? ` ${formatDisk(result.trashed)} moved to Trash; that frees space once it is emptied.` : ""}`,
        undo: moved.length ? moved : undefined,
      });
    } catch (error) {
      setNotice({ text: ipcErrorMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  const section = ({ group, title, hint }: (typeof GROUPS)[number]) => {
    const list = items.filter((item) => item.group === group);
    if (!list.length) return null;
    const open = list.filter((item) => !item.lock);
    const on = open.filter((item) => picked[item.id]).length;
    return (
      <div key={group}>
        <label className={`${COLUMNS} h-9 cursor-pointer text-11 font-medium text-ink-3`}>
          <Checkbox
            aria-label={title}
            disabled={open.length === 0}
            checked={open.length > 0 && on === open.length ? true : on > 0 ? "indeterminate" : false}
            onCheckedChange={(next) => setPicked((current) => ({ ...current, ...Object.fromEntries(open.map((item) => [item.id, next])) }))}
          />
          <span className="text-ink-2">{title}</span>
          <span className="col-span-2 text-right font-normal tabular-nums">
            {hint} · {formatDisk(list.reduce((sum, item) => sum + item.bytes, 0))}
          </span>
        </label>
        {list.map((item) => (
          <DiskRow
            key={item.id}
            item={item}
            checked={Boolean(picked[item.id])}
            here={here}
            onToggle={(next) => setPicked((current) => ({ ...current, [item.id]: next }))}
            onReveal={() => void bridge.revealComputerDisk({ id: item.id }).catch(() => {})}
          />
        ))}
      </div>
    );
  };

  return (
    <Group
      title="Using disk"
      action={
        <span className="flex items-center gap-2 text-12 tabular-nums text-ink-3">
          Checked {ago(check?.checkedAt ?? null, now)}
          <button
            type="button"
            data-check-again
            className={buttonClass({ variant: "ghost", size: 24 })}
            onClick={() => void run(bridge.checkComputerDisk({ fresh: true }))}
          >
            Check again
          </button>
        </span>
      }
    >
      {check === null && <p className="px-4 py-3 text-12 text-ink-3">Checking…</p>}
      {check !== null && items.length === 0 && <p className="px-4 py-3 text-12 text-ink-3">Nothing to clean.</p>}
      {GROUPS.map(section)}
      <div className="flex min-h-12 items-center justify-between gap-4 px-4 py-2">
        <span className="text-12 tabular-nums text-ink-2" role="status">
          {notice ? (
            <>
              {notice.text}{" "}
              {notice.undo && (
                <button
                  type="button"
                  data-undo
                  className="text-accent-ink"
                  onClick={() => void run(bridge.undoComputerDisk({ ids: notice.undo! })).then(() => setNotice({ text: "Put back." }))}
                >
                  Undo
                </button>
              )}
            </>
          ) : chosen.length ? (
            `${formatDisk(bytes)} selected${trash ? ` · ${trash} to Trash` : ""}${freeBytes !== null ? ` · ${formatDisk(freeBytes)} free now, ${formatDisk(freeBytes + deleted)} after` : ""}`
          ) : (
            "Nothing selected"
          )}
        </span>
        <button
          type="button"
          data-clean
          disabled={!chosen.length || busy}
          className={buttonClass({ variant: chosen.length ? "danger" : "secondary", size: 28 })}
          onClick={() => void clean()}
        >
          {chosen.length ? `Clean up ${chosen.length}` : "Clean up"}
        </button>
      </div>
      <p className="flex items-center gap-2 px-4 py-2 text-12 tabular-nums text-ink-3">
        Freed {formatDisk(check?.history.thisMonth ?? 0)} this month · last clean {check?.history.lastClean ? ago(check.history.lastClean, now) : "never"}
      </p>
    </Group>
  );
}

function DiskRow({
  item,
  checked,
  here,
  onToggle,
  onReveal,
}: {
  item: DiskItem;
  checked: boolean;
  here: boolean;
  onToggle: (next: boolean) => void;
  onReveal: () => void;
}) {
  return (
    <label className={`${COLUMNS} min-h-12 py-2 ${item.lock ? "opacity-60" : "cursor-pointer"}`}>
      <Checkbox aria-label={item.title} checked={checked && !item.lock} disabled={Boolean(item.lock)} onCheckedChange={onToggle} />
      <span className="grid min-w-0">
        <span className="truncate text-13 text-ink">{item.title}</span>
        <span className={`truncate text-12 ${item.lock ? "text-orange-ink" : "text-ink-3"}`}>{item.lock ? `${item.lock} · skipped` : item.detail}</span>
      </span>
      <span className="text-right text-12 tabular-nums text-ink-2">{formatDisk(item.bytes)}</span>
      {here ? (
        <IconButton size={24} label={`Show ${item.title} in Finder`} icon={FolderSearchIcon} onClick={(event) => (event.preventDefault(), onReveal())} />
      ) : (
        <span />
      )}
    </label>
  );
}
