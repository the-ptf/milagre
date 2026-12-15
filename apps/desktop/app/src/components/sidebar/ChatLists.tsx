import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link04Icon } from "@hugeicons/core-free-icons";
import { Icon } from "../primitives/Icon";
import { SectionLabel } from "../primitives/SectionLabel";
import type { ChatRowShow } from "@milagre/shared/chat-row";
import { useEvent } from "../../lib/stable";
import { useSettings } from "../../lib/settings";
import { freeDrop, freeRank } from "../../lib/chat-list";
import { getFreeOrder, placeChats } from "../../lib/chat-pins";
import { ChatRow, type ChatRowActions, type RowComputer, type SidebarRecent } from "./ChatRow";
import { isLinkScopeKey } from "@milagre/shared/chat-scopes";
import { hiddenAsks, withoutSubchats } from "@milagre/shared/subchats";
import { gridDrop, type GridDropTarget } from "@/lib/grid-drop";
import { useSidebarLinks } from "./SidebarLinks";
import { type FlatChat } from "../../lib/sidebar-scopes";
import {
  activeFamilyRoot,
  useUnfoldActiveFamily,
  jumpChatRows,
  railFamilies,
  rowKeys,
  shownChats,
  standInRow,
  useSubchatFolds,
  useListFolds,
  type ShownRow,
} from "../../lib/subchat-rows";
import { useSidebarKeys } from "./use-sidebar-keys";
import { useChatListDrag } from "./use-chat-list-drag";
import { DRAG_THRESHOLD, DROP_HINTS } from "./scope-drag";
import { type RowActionsNow, chatRowActions } from "./chat-row-actions";
import { reorderMotion, settleRows, type ReorderMotion } from "./reorder-motion";

const subchatAsks = (row: Pick<SidebarRecent, "mark">) => row.mark === "question" || row.mark === "waiting";

export type ScopeBadge = { projectImage: string | null; projectInitial: string; linkProjects?: number; projectChats?: boolean };

export type FlatScope = {
  name: string;
  badge: ScopeBadge;
  list: {
    isActive: (item: SidebarRecent) => boolean;
    actions: ChatRowActions;
    showHints: boolean;
    onPick: (item: SidebarRecent) => void;
    onHover: (item: SidebarRecent) => void;
    linkProjectId: string | null;
    computer?: RowComputer;
    show: ChatRowShow;
  };
  rows: SidebarRecent[];
};

type FlatTarget = { key: string; top: number; zone: "before" | "after" };

/** Free order's part of a flat list drag: where the row would land among the list's rows, shown as it moves and saved on drop. */
type FlatReorder = {
  start: (y: number) => void;
  hit: (x: number, y: number) => FlatTarget | null;
  show: (target: FlatTarget | null, x: number, y: number) => void;
  drop: (target: FlatTarget) => void;
  cancel: () => void;
};

function dragFlatRow(
  event: ReactPointerEvent<HTMLElement>,
  key: string,
  onDragging: (key: string | null) => void,
  reorder: FlatReorder | null,
  toGrid: boolean,
) {
  const start = { x: event.clientX, y: event.clientY };
  let started = false;
  let target: GridDropTarget | null = null;
  let placed: FlatTarget | null = null;
  const move = (moveEvent: PointerEvent) => {
    if (!started) {
      if (Math.hypot(moveEvent.clientX - start.x, moveEvent.clientY - start.y) < DRAG_THRESHOLD) return;
      started = true;
      reorder?.start(start.y);
      onDragging(key);
      document.body.style.cursor = "grabbing";
      document.body.style.userSelect = "none";
      window.getSelection()?.removeAllRanges();
    }
    placed = reorder?.hit(moveEvent.clientX, moveEvent.clientY) ?? null;
    reorder?.show(placed, moveEvent.clientX, moveEvent.clientY);
    target = !placed && toGrid ? gridDrop.hit(moveEvent.clientX, moveEvent.clientY, key) : null;
    gridDrop.show(target);
  };
  const stop = (dropping = false) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", escape, true);
    gridDrop.show(null);
    if (started && !(dropping && placed)) reorder?.cancel();
    onDragging(null);
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
  };
  const cancel = () => stop();
  const end = () => {
    stop(true);
    if (!started) return;
    const swallow = (click: MouseEvent) => {
      click.preventDefault();
      click.stopPropagation();
    };
    window.addEventListener("click", swallow, { capture: true, once: true });
    window.setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
    if (placed) reorder?.drop(placed);
    else if (target) gridDrop.drop(key, target);
  };
  const escape = (keyEvent: KeyboardEvent) => {
    if (keyEvent.key !== "Escape" || !started) return;
    keyEvent.preventDefault();
    stop();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("keydown", escape, true);
}

export const NO_BADGE: ScopeBadge = { projectImage: null, projectInitial: "" };

export const CHATS_BADGE: ScopeBadge = { projectImage: null, projectInitial: "", projectChats: true };

/** Where each scope's pinned rows portal to. Project groups name it Pinned; the one list leads with them unlabelled, each row showing its pin. */
export function PinnedArea({ anyPinned, label, children }: { anyPinned: boolean; label: boolean; children: ReactNode }) {
  return (
    <div data-all-pinned={anyPinned || undefined} className={anyPinned ? (label ? "mb-2" : "mb-px") : ""}>
      {anyPinned && label && (
        <p className="sidebar-copy mx-2 mb-1 flex h-8 items-center pl-2 text-[length:calc(12px+var(--sidebar-delta))] font-medium text-ink-3">Pinned</p>
      )}
      {children}
    </div>
  );
}

export function FlatChatList({
  chats,
  scopes,
  inbox = true,
}: {
  chats: (FlatChat & { offline?: boolean })[];
  scopes: Map<string, FlatScope>;
  inbox?: boolean;
}) {
  const keys = useSidebarKeys();
  const listRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const sidebarLinks = useSidebarLinks();
  const readScope = useEvent((scopeKey: string): RowActionsNow => {
    const scope = scopes.get(scopeKey);
    return { recents: scope?.rows ?? [], actions: scope?.list.actions ?? {}, sidebarLinks };
  });
  const nowOf = (scopeKey: string) => () => readScope(scopeKey);
  const [made] = useState(() => new Map<string, { source: ChatRowActions; linkProjectId: string | null; actions: ChatRowActions }>());
  const actionsOf = (scopeKey: string, scope: FlatScope) => {
    const hit = made.get(scopeKey);
    if (hit && hit.source === scope.list.actions && hit.linkProjectId === scope.list.linkProjectId) return hit.actions;
    const actions = chatRowActions(scope.list.actions, scope.list.linkProjectId, scopeKey, nowOf(scopeKey));
    made.set(scopeKey, { source: scope.list.actions, linkProjectId: scope.list.linkProjectId, actions });
    return actions;
  };
  const folds = useListFolds(inbox);
  const hintPositions = useMemo(() => {
    const positions = new Map<SidebarRecent, number>();
    for (const [key, { list, rows }] of scopes)
      if (list.showHints)
        jumpChatRows(rows, key, folds)
          .slice(0, 9)
          .forEach((row, at) => positions.set(row, at));
    return positions;
  }, [scopes, folds]);
  const shownFlat = useMemo(() => {
    const key = (chat: (typeof chats)[number]) => `${chat.scopeKey}#${chat.row.id}`;
    const byKey = new Map(chats.map((chat) => [key(chat), chat]));
    const parentOf = (at: string) => {
      const chat = byKey.get(at);
      return chat?.row.parent === undefined ? undefined : `${chat.scopeKey}#${chat.row.parent}`;
    };
    const shown = withoutSubchats(chats, key, parentOf);
    const carried = hiddenAsks(chats, key, parentOf, new Set(shown.map(key)), (chat) => subchatAsks(chat.row));
    return [...shown.filter((chat) => chat.row.pinned), ...shown.filter((chat) => !chat.row.pinned)].map(
      (item): ShownRow & { item: (typeof chats)[number]; mark?: SidebarRecent["mark"] } => {
        const hidden = carried.get(key(item));
        const mark = hidden && !subchatAsks(item.row) ? (hidden.some((chat) => chat.row.mark === "question") ? "question" : "waiting") : undefined;
        return { item, subchat: false, depth: 0, ...(mark ? { mark } : {}) };
      },
    );
  }, [chats]);
  const [line, setLine] = useState<number | null>(null);
  const free = useSettings().chatOrder === "free";
  const readShown = useEvent(() => shownFlat);
  const reorder = (source: string): FlatReorder => {
    let last: FlatTarget | null = null;
    let motion: ReorderMotion | null = null;
    const rowOf = (key: string) => listRef.current?.querySelector<HTMLElement>(`[data-chat-key="${CSS.escape(key)}"] [data-chat-id]`) ?? null;
    const keyOf = (row: HTMLElement) => row.closest<HTMLElement>("[data-chat-key]")?.dataset.chatKey;
    const inside = (x: number, y: number) => {
      const box = listRef.current?.getBoundingClientRect();
      return !!box && x >= box.left && x <= box.right && y >= box.top - 4 && y <= box.bottom + 4;
    };
    return {
      start: (y) => {
        const unpinned = readShown()
          .filter(({ item }) => !item.row.pinned)
          .map(({ item }) => rowOf(`${item.scopeKey}#${item.row.id}`));
        const dragged = rowOf(source);
        if (!listRef.current || !dragged || !unpinned.includes(dragged)) return;
        motion = reorderMotion(
          listRef.current,
          unpinned.filter((row): row is HTMLElement => !!row),
          dragged,
          y,
        );
      },
      hit: (x, y) => {
        if (!inside(x, y)) return (last = null);
        if (motion) {
          const found = motion.rowAt(y);
          if (found === "gap") return last;
          const key = found && keyOf(found.row);
          if (!found || !key) return (last = null);
          return (last = { key, zone: found.at < 0.5 ? "before" : "after", top: 0 });
        }
        const box = listRef.current!.getBoundingClientRect();
        const row = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-chat-id]");
        const key = row?.closest<HTMLElement>("[data-chat-key]")?.dataset.chatKey;
        if (!row || !key || !listRef.current!.contains(row)) return last;
        if (key === source) return (last = null);
        const rect = row.getBoundingClientRect();
        const zone = y < rect.top + rect.height / 2 ? "before" : "after";
        return (last = { key, zone, top: (zone === "before" ? rect.top : rect.bottom) - box.top });
      },
      show: (target, x, y) => {
        if (!motion) return setLine(target?.top ?? null);
        const row = target && rowOf(target.key);
        motion.show(inside(x, y) ? y : null, row ? motion.gapAt(row, target.zone) : null);
      },
      drop: (target) => {
        setLine(null);
        const saved = getFreeOrder();
        const now = Date.now();
        const others = readShown()
          .map(({ item }) => item)
          .filter((chat) => !chat.row.pinned && `${chat.scopeKey}#${chat.row.id}` !== source);
        const at = others.findIndex((chat) => `${chat.scopeKey}#${chat.row.id}` === target.key);
        if (at === -1) return motion?.release();
        if (motion && listRef.current) {
          motion.end();
          settleRows(listRef.current, rowOf(source), motion.moved());
        }
        motion = null;
        const list = others.map((chat) => {
          const key = `${chat.scopeKey}#${chat.row.id}`;
          return { key, rank: freeRank(saved, key, chat.row.details, now) };
        });
        placeChats(freeDrop(list, at + (target.zone === "after" ? 1 : 0), source));
      },
      cancel: () => {
        setLine(null);
        motion?.release();
        motion = null;
      },
    };
  };
  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const pressed = event.target as HTMLElement;
    const row = pressed.closest<HTMLElement>("[data-chat-key]");
    const key = row?.dataset.chatKey;
    if (!key || pressed.closest("a, input, [aria-haspopup]")) return;
    const toGrid = !isLinkScopeKey(key.slice(0, key.lastIndexOf("#")));
    if (!toGrid && !free) return;
    dragFlatRow(event, key, setDragging, free ? reorder(key) : null, toGrid);
  };
  const flatKeys = {
    key: (chat: (typeof chats)[number]) => `${chat.scopeKey}#${chat.row.id}`,
    parent: (chat: (typeof chats)[number]) => (chat.row.parent === undefined ? undefined : `${chat.scopeKey}#${chat.row.parent}`),
  };
  const isFlatActive = (chat: (typeof chats)[number]) => scopes.get(chat.scopeKey)?.list.isActive(chat.row) ?? false;
  const activeFlat = chats.find(isFlatActive);
  const standIn = standInRow(shownFlat, chats, flatKeys, isFlatActive);
  useUnfoldActiveFamily(activeFamilyRoot(chats, flatKeys, isFlatActive), activeFlat && flatKeys.key(activeFlat));
  return (
    <div ref={listRef} data-chat-list-flat className="relative flex flex-col gap-px" onPointerDown={startDrag}>
      {shownFlat.map(({ item: { scopeKey, row, offline }, subchat, depth, family, mark }) => {
        const scope = scopes.get(scopeKey)!;
        const { list } = scope;
        const position = list.showHints ? (hintPositions.get(row) ?? -1) : -1;
        const key = `${scopeKey}#${row.id}`;
        return (
          <div key={key} data-chat-key={key} data-offline={offline || undefined} className="contents">
            <ChatRow
              item={mark ? { ...row, mark } : row}
              active={list.isActive(row) || key === standIn}
              collapsed={false}
              actions={actionsOf(scopeKey, scope)}
              shortcutHint={position >= 0 && position < 9 ? keys.jump(position) : undefined}
              onPick={list.onPick}
              onHover={list.onHover}
              computer={list.computer}
              show={list.show}
              dimOffline
              linked={list.linkProjectId ? sidebarLinks.endsFor(scopeKey, row) : undefined}
              chatKey={key}
              subchat={subchat}
              depth={depth}
              family={inbox ? undefined : family}
              project={inbox ? scope.name : undefined}
              dragging={dragging === key}
              {...scope.badge}
            />
          </div>
        );
      })}
      {line !== null && (
        <div data-drop-line className="pointer-events-none absolute inset-x-3 z-30 h-0.5 -translate-y-1/2 rounded-full bg-accent" style={{ top: line }} />
      )}
    </div>
  );
}

export function ChatList({
  recents,
  scopeKey,
  isActive,
  collapsed,
  actions,
  showHints,
  onPick,
  onHover,
  linkProjectId,
  computer,
  show,
  dimOffline,
  header,
  pinnedTarget,
  anyPinned = false,
  projectName,
  projectImage,
  projectInitial,
  linkProjects,
}: {
  recents: SidebarRecent[];
  scopeKey: string;
  isActive: (item: SidebarRecent) => boolean;
  collapsed: boolean;
  actions: ChatRowActions;
  showHints: boolean;
  onPick: (item: SidebarRecent) => void;
  onHover?: (item: SidebarRecent) => void;
  linkProjectId: string | null;
  computer?: RowComputer;
  show: ChatRowShow;
  dimOffline?: boolean;
  header: ReactNode;
  pinnedTarget?: HTMLElement | null;
  anyPinned?: boolean;
  projectName?: string;
  projectImage?: string | null;
  projectInitial?: string;
  linkProjects?: number;
}) {
  const keys = useSidebarKeys();
  const sidebarLinks = useSidebarLinks();
  const { listRef, pinRef, drag, lifting, mark, foreignMark, announcement, rowActions, intent, startPointer, keyDown, keyUp } = useChatListDrag({
    recents,
    scopeKey,
    linkProjectId,
    actions,
    collapsed,
    sidebarLinks,
  });
  const pinned = recents.filter((item) => item.pinned);
  const rest = useMemo(() => recents.filter((item) => !item.pinned), [recents]);
  const folds = useSubchatFolds();
  const families = useMemo(() => (collapsed ? railFamilies(rest.map((row) => ({ scopeKey, row }))) : []), [rest, collapsed, scopeKey]);
  const shownRest = useMemo(
    () =>
      collapsed
        ? families.map(({ row: item }) => ({ item, subchat: false, depth: 0 }))
        : shownChats(rest, { ...rowKeys(scopeKey), folded: folds, asking: subchatAsks }),
    [rest, folds, collapsed, scopeKey, families],
  );
  const subchatsOf = useMemo(() => new Map(families.map(({ row, family }) => [row.id, family.slice(1)])), [families]);
  const activeRow = rest.find(isActive);
  useUnfoldActiveFamily(collapsed ? undefined : activeFamilyRoot(rest, rowKeys(scopeKey), isActive), activeRow && `${scopeKey}#${activeRow.id}`);
  const standIn = standInRow(shownRest, rest, rowKeys(scopeKey), isActive);
  const row = (item: SidebarRecent, index: number, shown?: ShownRow) => (
    <ChatRow
      key={item.id}
      item={item}
      subchat={shown?.subchat}
      subchats={subchatsOf.get(item.id)}
      depth={shown?.depth}
      family={shown?.family}
      onPick={onPick}
      active={isActive(item) || `${scopeKey}#${item.id}` === standIn}
      collapsed={collapsed}
      actions={rowActions}
      shortcutHint={showHints && index < 9 ? keys.jump(index) : undefined}
      onHover={onHover}
      computer={pinnedTarget !== undefined && !item.pinned ? undefined : computer}
      show={show}
      dimOffline={dimOffline || (Boolean(pinnedTarget) && Boolean(item.pinned))}
      dragging={drag?.id === item.id}
      linked={linkProjectId ? sidebarLinks.endsFor(scopeKey, item) : undefined}
      chatKey={`${scopeKey}#${item.id}`}
      project={projectName}
      projectImage={projectImage}
      projectInitial={projectInitial}
      linkProjects={linkProjects}
    />
  );

  const target = (invalid: boolean, hint: string | null) => (
    <>
      {invalid && hint ? (
        <span className="absolute left-0 top-full z-40 mt-1 rounded-chip bg-surface px-2 py-1 text-11 text-red-ink shadow-raised">{hint}</span>
      ) : (
        <Icon icon={Link04Icon} size={14} />
      )}
    </>
  );
  const targetClass = (invalid: boolean) =>
    `pointer-events-none z-30 flex items-center justify-end rounded-control pr-2 ring-2 ${invalid ? "bg-red-tint ring-red" : "bg-accent-tint text-accent-ink ring-accent"}`;
  const indicator = (inPins: boolean) =>
    mark?.inPins === inPins &&
    drag?.target?.id &&
    drag.target.scope === undefined &&
    mark &&
    intent !== "none" &&
    (drag.target.zone === "on" ? (
      <div
        data-drop-target={typeof intent === "object" ? "invalid" : "link"}
        className={`absolute inset-x-2 ${targetClass(typeof intent === "object")}`}
        style={{ top: mark.top, height: mark.height }}
      >
        {target(typeof intent === "object", typeof intent === "object" ? DROP_HINTS[intent.invalid] : null)}
      </div>
    ) : (
      !(lifting && !inPins && intent === "move") && (
        <div
          data-drop-line
          className="pointer-events-none absolute inset-x-3 z-30 h-0.5 -translate-y-1/2 rounded-full bg-accent"
          style={{ top: drag.target.zone === "before" ? mark.top : mark.top + mark.height }}
        />
      )
    ));
  const foreignIndicator =
    foreignMark &&
    drag?.target?.scope !== undefined &&
    intent !== "none" &&
    createPortal(
      <div
        data-drop-target={typeof intent === "object" ? "invalid" : "link"}
        data-drop-scope={drag.target.scope}
        className={`fixed ${targetClass(typeof intent === "object")}`}
        style={{ top: foreignMark.top, left: foreignMark.left + 8, width: foreignMark.width - 16, height: foreignMark.height }}
      >
        {target(typeof intent === "object", typeof intent === "object" ? DROP_HINTS[intent.invalid] : null)}
      </div>,
      document.body,
    );
  const pinnedRows = pinnedTarget ? (
    <div ref={pinRef} data-chat-list-pins data-chat-scope={scopeKey} className="relative">
      {drag && pinned.length === 0 && !anyPinned && !collapsed && (
        <div className="sidebar-copy mx-2 mb-1 flex h-8 items-center pl-2">
          <SectionLabel as="span">Pinned</SectionLabel>
        </div>
      )}
      {drag && pinned.length === 0 && !collapsed && (
        <div
          data-pin-zone
          className={`mx-2 mb-1 flex h-8 items-center justify-center rounded-control border border-dashed text-12 ${drag.target?.id === null ? "border-accent bg-accent-tint text-accent-ink" : "border-line-strong text-ink-3"}`}
        >
          Drop here to pin
        </div>
      )}
      {pinned.length > 0 && (
        <div data-pinned-chats className="flex flex-col gap-px">
          {pinned.map((item, index) => row(item, index))}
        </div>
      )}
      {indicator(true)}
    </div>
  ) : null;

  return (
    <div ref={listRef} data-chat-list data-chat-scope={scopeKey} className="relative" onPointerDown={startPointer} onKeyDown={keyDown} onKeyUp={keyUp}>
      {pinnedTarget ? (
        createPortal(pinnedRows, pinnedTarget)
      ) : (
        <>
          {(pinned.length > 0 || drag) && !collapsed && (
            <div className="sidebar-copy mx-2 mb-1 flex h-8 items-center pl-2">
              <SectionLabel as="span">Pinned</SectionLabel>
            </div>
          )}
          {drag && pinned.length === 0 && !collapsed && (
            <div
              data-pin-zone
              className={`mx-2 mb-1 flex h-8 items-center justify-center rounded-control border border-dashed text-12 ${drag.target?.id === null ? "border-accent bg-accent-tint text-accent-ink" : "border-line-strong text-ink-3"}`}
            >
              Drop here to pin
            </div>
          )}
          {pinned.length > 0 && (
            <div data-pinned-chats className="mb-2">
              <div className="flex flex-col gap-px">{pinned.map((item, index) => row(item, index))}</div>
            </div>
          )}
        </>
      )}
      {collapsed && pinned.length > 0 && <div className="mx-auto mb-2 h-px w-5 bg-line" />}
      {header}
      <div className="flex flex-col gap-px">{shownRest.map((shown, index) => row(shown.item, pinned.length + index, shown))}</div>

      {indicator(false)}
      {foreignIndicator}

      <div aria-live="assertive" className="sr-only">
        {announcement}
      </div>
    </div>
  );
}
