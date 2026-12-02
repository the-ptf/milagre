import { useState } from "react";
import {
  ArrowDown01Icon,
  ArrowRight01Icon,
  BotIcon,
  Globe02Icon,
  PauseIcon,
  PlayIcon,
  ServerStack01Icon,
  SourceCodeSquareIcon,
  StopIcon,
} from "@hugeicons/core-free-icons";
import { formatMemory, type ComputerItem } from "@milagre/shared/computer-resources";
import { groupByChat, idleFor, idleList, sizeOf, type ChatGroup } from "@milagre/shared/computer-items";
import type { MilagreBridge } from "../../electron";
import { ipcErrorMessage } from "@milagre/shared/result";
import { buttonClass, IconButton } from "../primitives/Button";
import { Icon } from "../primitives/Icon";
import { SpinnerRing } from "../primitives/SpinnerRing";
import { Group } from "../settings/SettingsGroup";

const KIND_ICON = { agent: BotIcon, browser: Globe02Icon, terminal: SourceCodeSquareIcon, server: ServerStack01Icon, app: BotIcon } as const;
const KIND_NAME = { agent: "Agent", browser: "Chat browser", terminal: "Terminal", server: "Dev server", app: "Milagre" } as const;
const COLUMNS = "grid grid-cols-[minmax(0,1fr)_56px_72px_72px] items-center gap-3 px-4";
const NO_APPS: Array<{ name: string; bytes: number }> = [];
const mem = (bytes: number) => formatMemory(bytes);

type Bridge = Pick<MilagreBridge, "freeComputerItems" | "pauseComputerItem" | "restartComputerItem" | "interruptAgent">;

function ProcessRow({ item, bridge, run }: { item: ComputerItem; bridge: Bridge; run: (work: () => Promise<unknown>) => void }) {
  const acts = item.kind === "terminal" || item.kind === "server";
  const label =
    item.kind === "server"
      ? `${item.detail ?? "Dev server"}${item.port ? ` :${item.port}` : ""}`
      : item.kind === "terminal"
        ? "Terminal"
        : KIND_NAME[item.kind];
  const detail = item.paused ? "Paused" : item.kind === "server" ? "Dev server" : KIND_NAME[item.kind];
  const grow = item.grow && !item.paused ? `+${mem(item.grow.bytes)} in ${Math.round(item.grow.ms / 60_000)} min` : null;
  return (
    <div data-process-row={item.id} className={`group ${COLUMNS} min-h-10 py-1.5 pl-11`}>
      <div className="flex min-w-0 items-center gap-2.5">
        <Icon icon={KIND_ICON[item.kind]} size={14} className="shrink-0 text-ink-3" />
        <span className="grid min-w-0">
          <span className="truncate text-13 text-ink">{label}</span>
          <span className={`truncate text-12 ${grow ? "text-orange-ink" : "text-ink-3"}`}>{grow ?? detail}</span>
        </span>
      </div>
      <span className={`text-right text-12 tabular-nums ${!item.paused && item.cpu > 100 ? "text-orange-ink" : "text-ink-2"}`}>
        {item.paused ? 0 : Math.round(item.cpu)}%
      </span>
      <span className="text-right text-12 tabular-nums text-ink-2">{mem(item.bytes)}</span>
      <span className={`flex justify-end gap-1 ${item.paused ? "" : "opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"}`}>
        {acts && (
          <IconButton
            size={24}
            label={`${item.paused ? "Resume" : "Pause"} ${label}`}
            icon={item.paused ? PlayIcon : PauseIcon}
            onClick={() => run(() => bridge.pauseComputerItem({ id: item.id, paused: !item.paused }))}
          />
        )}
        <IconButton
          size={24}
          label={`Stop ${label}`}
          icon={StopIcon}
          onClick={() => run(() => bridge.freeComputerItems({ ids: [item.id] }))}
          variant="danger-ghost"
        />
      </span>
    </div>
  );
}

function ChatRow({ chat, bridge, run }: { chat: ChatGroup; bridge: Bridge; run: (work: () => Promise<unknown>) => void }) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const stoppable = chat.items.filter((item) => item.stoppable);
  const detail = chat.running ? "Turn running" : `Idle ${idleFor(chat.idleFor)} · agent wakes on your next message`;
  return (
    <>
      <div data-chat-row={chat.chatId} className={`${COLUMNS} min-h-12 py-2`}>
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            aria-expanded={open}
            aria-label={`${open ? "Hide" : "Show"} processes of ${chat.title}`}
            onClick={() => setOpen(!open)}
            className="flex size-6 shrink-0 items-center justify-center rounded-control text-ink-3 hover:bg-hover"
          >
            <Icon icon={open ? ArrowDown01Icon : ArrowRight01Icon} size={14} />
          </button>
          <span className="grid min-w-0">
            <span className="flex items-center gap-2 truncate text-13 font-medium text-ink">
              {chat.running && <SpinnerRing size={12} />}
              <span className="truncate">{chat.title}</span>
            </span>
            <span className="truncate text-12 text-ink-3">
              {[chat.project, detail, `${chat.items.length} ${chat.items.length === 1 ? "process" : "processes"}`].filter(Boolean).join(" · ")}
            </span>
          </span>
        </div>
        <span className={`text-right text-12 tabular-nums ${chat.cpu > 100 ? "text-orange-ink" : "text-ink-2"}`}>{Math.round(chat.cpu)}%</span>
        <span className="text-right text-12 tabular-nums text-ink-2">{mem(chat.bytes)}</span>
        <span className="flex justify-end">
          {chat.running ? (
            confirm ? (
              <button
                type="button"
                className={buttonClass({ variant: "danger-ghost", size: 28 })}
                onClick={() => (setConfirm(false), run(() => bridge.interruptAgent(chat.chatId)))}
              >
                Stop turn
              </button>
            ) : (
              <IconButton
                size={24}
                label={`Stop the turn in ${chat.title}`}
                icon={StopIcon}
                onClick={() => setConfirm(true)}
                onBlur={() => setConfirm(false)}
                variant="danger-ghost"
              />
            )
          ) : (
            <button
              type="button"
              className={buttonClass({ variant: "ghost", size: 28 })}
              onClick={() => run(() => bridge.freeComputerItems({ ids: stoppable.map((item) => item.id) }))}
            >
              Stop
            </button>
          )}
        </span>
      </div>
      {open && chat.items.map((item) => <ProcessRow key={item.id} item={item} bridge={bridge} run={run} />)}
    </>
  );
}

/** Settings › a computer › Using memory: what runs there by Chat, with Pause and Stop; Milagre only lists what it started. */
export function UsingMemory({
  items,
  others = NO_APPS,
  othersRest = 0,
  bridge,
  refresh,
}: {
  items: ComputerItem[];
  others?: Array<{ name: string; bytes: number }>;
  othersRest?: number;
  bridge: Bridge;
  refresh: () => void;
}) {
  const [othersOpen, setOthersOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [restart, setRestart] = useState<string[]>([]);
  const { chats, orphans } = groupByChat(items);
  const idle = idleList(items);
  const run = (work: () => Promise<unknown>) =>
    void work().then(
      (result) => {
        const done = result as { freed?: number; results?: Array<{ id: string; restartable?: boolean }> } | null;
        setNotice(done?.freed ? `Freed ${mem(done.freed)}.` : null);
        setRestart(done?.results?.filter((entry) => entry.restartable).map((entry) => entry.id) ?? []);
        refresh();
        return result;
      },
      (error) => setNotice(ipcErrorMessage(error)),
    );
  return (
    <Group title="Using memory">
      <div className={`${COLUMNS} h-8 text-11 font-medium text-ink-3`}>
        <span>Grouped by Chat</span>
        <span className="text-right">CPU</span>
        <span className="text-right">Memory</span>
        <span />
      </div>
      {chats.length === 0 && orphans.length === 0 && <p className="px-4 py-3 text-12 text-ink-3">Nothing started by Milagre is running.</p>}
      {chats.map((chat) => (
        <ChatRow key={chat.chatId} chat={chat} bridge={bridge} run={run} />
      ))}
      {orphans.length > 0 && (
        <>
          <div className={`${COLUMNS} h-8 text-11 font-medium text-ink-3`}>
            <span>No Chat · {orphans.length}</span>
            <span />
            <span />
            <span className="flex justify-end">
              <button
                type="button"
                className={buttonClass({ variant: "ghost", size: 24 })}
                onClick={() => run(() => bridge.freeComputerItems({ ids: orphans.map((item) => item.id) }))}
              >
                Stop all
              </button>
            </span>
          </div>
          {orphans.map((item) => (
            <ProcessRow key={item.id} item={item} bridge={bridge} run={run} />
          ))}
        </>
      )}
      {others.length > 0 && (
        <>
          <button
            type="button"
            aria-expanded={othersOpen}
            onClick={() => setOthersOpen(!othersOpen)}
            className={`${COLUMNS} h-8 w-full text-left text-11 font-medium text-ink-3 hover:bg-hover`}
          >
            <span className="flex items-center gap-1.5">
              <Icon icon={othersOpen ? ArrowDown01Icon : ArrowRight01Icon} size={12} />
              Other apps · {mem(sizeOf(others) + othersRest)}
            </span>
            <span />
            <span />
            <span className="text-right font-normal">Milagre never stops these</span>
          </button>
          {othersOpen && (
            <>
              {others.map((app) => (
                <div key={app.name} className={`${COLUMNS} min-h-8 py-1 pl-11`}>
                  <span className="truncate text-13 text-ink-2">{app.name}</span>
                  <span />
                  <span className="text-right text-12 tabular-nums text-ink-2">{mem(app.bytes)}</span>
                  <span />
                </div>
              ))}
              <p className="px-4 py-2 pl-11 text-12 tabular-nums text-ink-3">Everything else: {mem(othersRest)}</p>
            </>
          )}
        </>
      )}
      <div className="flex min-h-12 items-center justify-between gap-4 px-4 py-2">
        <span className="text-12 tabular-nums text-ink-2" role="status">
          {notice ??
            (idle.length ? `${mem(sizeOf(idle))} held by idle Chats and processes with no Chat. Stopping frees it; files stay.` : "Nothing idle to stop.")}
        </span>
        {restart.length > 0 && (
          <button
            type="button"
            data-restart
            className={buttonClass({ variant: "secondary", size: 28 })}
            onClick={() =>
              void Promise.all(restart.map((id) => bridge.restartComputerItem({ id }))).then(
                () => (setRestart([]), setNotice("Restarted.")),
                (error) => setNotice(ipcErrorMessage(error)),
              )
            }
          >
            Restart
          </button>
        )}
        <button
          type="button"
          data-stop-idle
          disabled={idle.length === 0}
          className={buttonClass({ variant: idle.length ? "danger" : "secondary", size: 28 })}
          onClick={() => run(() => bridge.freeComputerItems({ ids: idle.map((item) => item.id) }))}
        >
          {idle.length ? `Stop ${idle.length} idle` : "Stop idle"}
        </button>
      </div>
    </Group>
  );
}
