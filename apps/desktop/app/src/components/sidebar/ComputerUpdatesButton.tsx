import { useContext, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import {
  Alert02Icon,
  Cancel01Icon,
  Clock01Icon,
  ComputerArrowUpIcon,
  ComputerIcon,
  Download04Icon,
  LaptopIcon,
  RefreshCwIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import {
  actionable,
  blocksInstall,
  offerId,
  running,
  tools,
  updateAction,
  type ComputerUpdates,
  type Offer,
  type UpdateGroup,
} from "@milagre/shared/computer-updates";
import { useAnchoredPopover } from "../agents/useAnchoredPopover";
import { MilagreLogo, ProviderLogo } from "../ProviderLogo";
import { Button, IconButton } from "../primitives/Button";
import { Icon } from "../primitives/Icon";
import { ScrollArea } from "../primitives/ScrollArea";
import { SpinnerRing } from "../primitives/SpinnerRing";
import { UpdateComputers } from "./use-computer-updates";

function Collapse({ children, index }: { children: ReactNode; index: number }) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      initial={false}
      animate={{ height: "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={reduced ? { duration: 0 } : { duration: 0.22, delay: Math.min(index, 4) * 0.035, ease: [0.23, 1, 0.32, 1] }}
      className="overflow-hidden"
    >
      {children}
    </motion.div>
  );
}

function Actions({ rows, store, name, tool, disabled }: { rows: Offer[]; store: ComputerUpdates; name: string; tool?: Offer["tool"]; disabled: boolean }) {
  const retry = rows.every((row) => row.status === "failed");
  const visible = tool && retry;
  return (
    <div
      className={`flex shrink-0 overflow-hidden transition-[width,opacity] duration-180 ease-out motion-reduce:transition-none ${visible ? "w-[52px]" : "w-0 opacity-0 group-hover/update:w-[52px] group-hover/update:opacity-100 group-focus-within/update:w-[52px] group-focus-within/update:opacity-100 pointer-coarse:w-[52px] pointer-coarse:opacity-100"}`}
    >
      <div className="flex shrink-0 pl-1">
        <IconButton size={24} label={`Dismiss ${name} for 48 hours`} icon={Clock01Icon} onClick={() => rows[0] && store.snooze(rows[0].host, tool)} />
        <IconButton
          size={24}
          label={`${retry ? "Retry" : "Update"} ${name}`}
          icon={retry ? RefreshCwIcon : Download04Icon}
          disabled={disabled}
          onClick={() => void store.update(rows)}
        />
      </div>
    </div>
  );
}

function Progress({ row }: { row: Offer }) {
  const reduced = useReducedMotion();
  return (
    <span role="status" className="ml-2 inline-flex shrink-0 items-center gap-1 text-12 text-ink-2">
      {row.status === "done" ? (
        <span className="flex items-center gap-1 text-green-ink">
          <motion.span initial={reduced ? false : { clipPath: "inset(0 100% 0 0)" }} animate={{ clipPath: "inset(0 0% 0 0)" }} transition={{ duration: 0.22 }}>
            <Icon icon={Tick02Icon} size={14} />
          </motion.span>
          Updated
        </span>
      ) : row.status === "queued" ? (
        "Queued"
      ) : (
        <>
          <SpinnerRing size={12} />
          {row.percent == null ? <span className="sr-only">Updating</span> : `${row.percent}%`}
        </>
      )}
    </span>
  );
}

const line = "group/update flex h-8 items-center rounded-control px-2 hover:bg-hover focus-within:bg-hover";
type Props = { store: ComputerUpdates; disabled: boolean };
function ToolRow({ row, store, disabled }: Props & { row: Offer }) {
  const name = tools[row.tool];
  return (
    <div className={`${line} ml-6`} data-update-tool={row.tool}>
      {row.tool === "milagre" ? <MilagreLogo size={16} /> : <ProviderLogo provider={row.tool} />}
      <span className="ml-2 truncate">{name}</span>
      {row.status === "failed" && (
        <IconButton size={20} label={row.error || "Update failed. Try again."} className="ml-0.5">
          <Icon icon={Alert02Icon} size={14} className="text-red-ink" />
        </IconButton>
      )}
      <span className="ml-auto flex min-w-0 items-center gap-2 pl-2 text-12 tabular-nums text-ink-3" title={`${row.from} → ${row.version}`}>
        <span className="truncate">{row.from}</span>→<span className="truncate font-medium text-ink">{row.version}</span>
      </span>
      {actionable(row) ? <Actions rows={[row]} name={name} store={store} tool={row.tool} disabled={disabled} /> : <Progress row={row} />}
    </div>
  );
}

function Group({ group, first, store, disabled }: Props & { group: UpdateGroup; first: boolean }) {
  const { target, rows } = group;
  const present = useIsPresent();
  const pending = rows.filter(actionable);
  const active = rows.some(running);
  return (
    <>
      {!first && present && <div className="mx-2 border-t border-line" data-update-divider />}
      <div className="py-1.5">
        <div className={line}>
          <Icon icon={target.local ? LaptopIcon : ComputerIcon} className="shrink-0 text-ink-2" />
          <span className="ml-2 truncate font-semibold">{target.name}</span>
          {target.local && <span className="ml-2 truncate text-12 text-ink-3">This computer</span>}
          <span className="flex-1" />
          {active && rows.length > 1 && (
            <span className="text-12 text-ink-3">
              {rows.filter((r) => r.status === "done").length} of {rows.length}
            </span>
          )}
          {!active && pending.length > 0 && <Actions rows={pending} store={store} name={target.name} disabled={disabled} />}
        </div>
        <AnimatePresence initial={false}>
          {rows.map((row, index) => (
            <Collapse key={offerId(row)} index={index}>
              <ToolRow row={row} store={store} disabled={disabled} />
            </Collapse>
          ))}
        </AnimatePresence>
      </div>
    </>
  );
}

function UpdatesPopover({ store, groups }: { store: ComputerUpdates; groups: UpdateGroup[] }) {
  const [opened, setOpened] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const bounds = useAnchoredPopover({ opened, setOpened, trigger, panel, width: 380, height: 560 });
  const rows = groups.flatMap((group) => group.rows);
  const restarting = store.restartingLocally();
  const { pending: offers, busy, retry, label } = updateAction(rows);
  const pending = offers.filter((row) => !groups.find((group) => group.target.id === row.host)?.target.offline);
  return (
    <>
      <IconButton
        size={32}
        ref={trigger}
        label="Computers with updates"
        side="top"
        tooltip={!opened}
        aria-haspopup="dialog"
        aria-expanded={opened}
        data-computer-updates
        onClick={() => {
          if (!opened) void store.refreshAll();
          setOpened(!opened);
        }}
      >
        <Icon icon={ComputerArrowUpIcon} />
        <span aria-hidden className="absolute right-1 top-1 size-1.5 rounded-full bg-orange" />
      </IconButton>
      {opened &&
        createPortal(
          <div
            role="dialog"
            ref={panel}
            aria-label="Updates"
            style={bounds}
            className="no-drag fixed z-50 flex flex-col overflow-hidden rounded-card bg-surface text-13 text-ink shadow-raised"
          >
            <div className="flex h-11 shrink-0 items-center justify-between border-b border-line pl-4 pr-2.5">
              <h2 className="text-15 font-semibold">Updates</h2>
              <IconButton
                label="Close updates"
                icon={Cancel01Icon}
                onClick={() => {
                  setOpened(false);
                  trigger.current?.focus();
                }}
              />
            </div>
            <ScrollArea className="min-h-0 px-2">
              <AnimatePresence initial={false}>
                {groups.map((group, index) => (
                  <Collapse key={group.target.id} index={index}>
                    <Group store={store} group={group} first={index === 0} disabled={restarting || !!group.target.offline || group.rows.some(blocksInstall)} />
                  </Collapse>
                ))}
              </AnimatePresence>
            </ScrollArea>
            <div className="shrink-0 border-t border-line px-4 py-3">
              <Button className="w-full" disabled={busy || !pending.length} onClick={() => void store.update(pending)}>
                {!busy && pending.length > 0 && <Icon icon={retry ? RefreshCwIcon : Download04Icon} />}
                {label}
              </Button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

function Trigger({ store }: { store: ComputerUpdates }) {
  const groups = useSyncExternalStore(store.subscribe, store.snapshot);
  return groups.length ? <UpdatesPopover store={store} groups={groups} /> : null;
}
export function ComputerUpdatesButton() {
  const store = useContext(UpdateComputers);
  return store ? <Trigger store={store} /> : null;
}
