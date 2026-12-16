import { useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link04Icon } from "@hugeicons/core-free-icons";
import { Icon } from "../primitives/Icon";
import { SectionLabel } from "../primitives/SectionLabel";
import type { ChatRowShow } from "@milagre/shared/chat-row";
import { useEvent } from "../../lib/stable";
import { useSettings } from "../../lib/settings";
import { ChatRow, type ChatRowActions, type RowComputer, type SidebarRecent } from "./ChatRow";
import { isLinkScopeKey } from "@milagre/shared/chat-scopes";
import { hiddenAsks, withoutSubchats } from "@milagre/shared/subchats";
import { linkProblem } from "@milagre/shared/chat-links";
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
import { DROP_HINTS } from "./scope-drag";
import { type RowActionsNow, chatRowActions } from "./chat-row-actions";
import { dragFlatRow, flatRowDrag, type FlatLinkDrop, type FlatLinkMark } from "./flat-row-drag";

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

/** The ring over a row a dragged Chat would link with; `hint` says why it can't instead. */
function LinkDropMark({ className, style, hint, scope }: { className: string; style: CSSProperties; hint: string | null; scope?: string }) {
  return (
    <div
      data-drop-target={hint ? "invalid" : "link"}
      data-drop-scope={scope}
      className={`pointer-events-none z-[5] flex items-center justify-end rounded-control pr-2 ring-2 ${hint ? "bg-red-tint ring-red" : "bg-accent-tint text-accent-ink ring-accent"} ${className}`}
      style={style}
    >
      {hint ? (
        <span className="absolute left-0 top-full z-40 mt-1 rounded-chip bg-surface px-2 py-1 text-11 text-red-ink shadow-raised">{hint}</span>
      ) : (
        <Icon icon={Link04Icon} size={14} />
      )}
    </div>
  );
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
  const [linkMark, setLinkMark] = useState<FlatLinkMark | null>(null);
  const free = useSettings().chatOrder === "free";
  const readShown = useEvent(() => shownFlat.map(({ item }) => item));
  const chatAt = (key: string) => readShown().find((chat) => `${chat.scopeKey}#${chat.row.id}` === key);
  const worktreeAt = (key: string) => {
    const chat = chatAt(key);
    const projectId = chat && sidebarLinks.projectIdOf(chat.scopeKey);
    const path = chat?.row.details?.path;
    return chat && projectId && path && !chat.row.pending ? { chat, end: { project_id: projectId, worktree_path: path } } : null;
  };
  const linkDrop = (source: string, target: string): FlatLinkDrop | null => {
    const from = worktreeAt(source);
    const onto = worktreeAt(target);
    return from && onto ? (linkProblem(sidebarLinks.links, from.end, onto.end) ?? "link") : null;
  };
  const onLink = (source: string, target: string, row: HTMLElement) => {
    const from = chatAt(source);
    const onto = chatAt(target);
    if (!from || !onto) return;
    const aside = row.closest("aside")?.getBoundingClientRect();
    sidebarLinks.ask(
      { scopeKey: from.scopeKey, item: from.row },
      { scopeKey: onto.scopeKey, item: onto.row },
      { top: Math.max(8, row.getBoundingClientRect().top), left: (aside?.right ?? 0) + 8 },
    );
  };
  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const pressed = event.target as HTMLElement;
    const row = pressed.closest<HTMLElement>("[data-chat-key]");
    const key = row?.dataset.chatKey;
    if (!key || pressed.closest("a, input, [aria-haspopup]")) return;
    const toGrid = !isLinkScopeKey(key.slice(0, key.lastIndexOf("#")));
    if (!toGrid && !free) return;
    dragFlatRow(event, key, setDragging, flatRowDrag(key, { list: listRef, free, rows: readShown, linkDrop, onLink, setLine, setLinkMark }), toGrid);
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
      {linkMark && (
        <LinkDropMark
          className="absolute inset-x-2"
          style={{ top: linkMark.top, height: linkMark.height }}
          hint={linkMark.drop === "link" ? null : DROP_HINTS[linkMark.drop]}
        />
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

  const invalidHint = typeof intent === "object" ? DROP_HINTS[intent.invalid] : null;
  const indicator = (inPins: boolean) =>
    mark?.inPins === inPins &&
    drag?.target?.id &&
    drag.target.scope === undefined &&
    mark &&
    intent !== "none" &&
    (drag.target.zone === "on" ? (
      <LinkDropMark className="absolute inset-x-2" style={{ top: mark.top, height: mark.height }} hint={invalidHint} />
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
      <LinkDropMark
        className="fixed"
        scope={drag.target.scope}
        style={{ top: foreignMark.top, left: foreignMark.left + 8, width: foreignMark.width - 16, height: foreignMark.height }}
        hint={invalidHint}
      />,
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
