import { type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { gridDrop, type GridDropTarget } from "@/lib/grid-drop";
import { freeDrop, freeRank } from "../../lib/chat-list";
import { getFreeOrder, placeChats } from "../../lib/chat-pins";
import type { SidebarRecent } from "./ChatRow";
import type { LinkDropProblem } from "./SidebarLinks";
import { DRAG_THRESHOLD } from "./scope-drag";
import { reorderMotion, settleRows, type ReorderMotion } from "./reorder-motion";

type FlatTarget = { key: string; top: number; zone: "before" | "after" | "on" };

/** What dropping one row on another would do: "link" asks to create a Link; a problem says why it can't. */
export type FlatLinkDrop = "link" | LinkDropProblem;

export type FlatLinkMark = { top: number; height: number; drop: FlatLinkDrop };

/** A flat list drag: where the row would land among the list's rows (free order) or which row it would link with, shown as it moves and acted on at drop. */
export type FlatReorder = {
  start: (y: number) => void;
  hit: (x: number, y: number) => FlatTarget | null;
  show: (target: FlatTarget | null, x: number, y: number) => void;
  drop: (target: FlatTarget) => void;
  cancel: () => void;
};

type FlatRow = { scopeKey: string; row: SidebarRecent };

type FlatDragContext = {
  list: RefObject<HTMLDivElement | null>;
  free: boolean;
  rows: () => FlatRow[];
  linkDrop: (source: string, target: string) => FlatLinkDrop | null;
  onLink: (source: string, target: string, row: HTMLElement) => void;
  setLine: (top: number | null) => void;
  setLinkMark: (mark: FlatLinkMark | null) => void;
};

const keyOfChat = (chat: FlatRow) => `${chat.scopeKey}#${chat.row.id}`;

function zoneAt(at: number, linkable: boolean): FlatTarget["zone"] {
  if (linkable) return at < 1 / 3 ? "before" : at > 2 / 3 ? "after" : "on";
  return at < 0.5 ? "before" : "after";
}

export function flatRowDrag(source: string, { list, free, rows, linkDrop, onLink, setLine, setLinkMark }: FlatDragContext): FlatReorder {
  let last: FlatTarget | null = null;
  let motion: ReorderMotion | null = null;
  const rowOf = (key: string) => list.current?.querySelector<HTMLElement>(`[data-chat-key="${CSS.escape(key)}"] [data-chat-id]`) ?? null;
  const keyOf = (row: HTMLElement) => row.closest<HTMLElement>("[data-chat-key]")?.dataset.chatKey;
  const inside = (x: number, y: number) => {
    const box = list.current?.getBoundingClientRect();
    return !!box && x >= box.left && x <= box.right && y >= box.top - 4 && y <= box.bottom + 4;
  };
  const place = (key: string, at: number, top: number) => {
    const zone = zoneAt(at, linkDrop(source, key) !== null);
    return (last = zone === "on" || free ? { key, zone, top } : null);
  };
  const clear = () => {
    setLine(null);
    setLinkMark(null);
  };
  return {
    start: (y) => {
      if (!free) return;
      const unpinned = rows()
        .filter((chat) => !chat.row.pinned)
        .map((chat) => rowOf(keyOfChat(chat)));
      const dragged = rowOf(source);
      if (!list.current || !dragged || !unpinned.includes(dragged)) return;
      motion = reorderMotion(
        list.current,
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
        return place(key, found.at, 0);
      }
      const box = list.current!.getBoundingClientRect();
      const row = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-chat-id]");
      const key = row?.closest<HTMLElement>("[data-chat-key]")?.dataset.chatKey;
      if (!row || !key || !list.current!.contains(row)) return last;
      if (key === source) return (last = null);
      const rect = row.getBoundingClientRect();
      const target = place(key, (y - rect.top) / rect.height, 0);
      if (target && target.zone !== "on") target.top = (target.zone === "before" ? rect.top : rect.bottom) - box.top;
      return target;
    },
    show: (target, x, y) => {
      const row = target && rowOf(target.key);
      const drop = target?.zone === "on" ? linkDrop(source, target.key) : null;
      if (row && drop && list.current) {
        const top = (motion?.top(row) ?? row.getBoundingClientRect().top) - list.current.getBoundingClientRect().top;
        setLinkMark({ top, height: row.getBoundingClientRect().height, drop });
      } else setLinkMark(null);
      if (!motion) return setLine(target && target.zone !== "on" ? target.top : null);
      const zone = target?.zone;
      motion.show(inside(x, y) ? y : null, !row || !zone ? null : zone === "on" ? "keep" : motion.gapAt(row, zone));
    },
    drop: (target) => {
      clear();
      if (target.zone === "on") {
        motion?.release();
        motion = null;
        const row = rowOf(target.key);
        if (row && linkDrop(source, target.key) === "link") onLink(source, target.key, row);
        return;
      }
      const saved = getFreeOrder();
      const now = Date.now();
      const others = rows().filter((chat) => !chat.row.pinned && keyOfChat(chat) !== source);
      const at = others.findIndex((chat) => keyOfChat(chat) === target.key);
      if (at === -1) return motion?.release();
      if (motion && list.current) {
        motion.end();
        settleRows(list.current, rowOf(source), motion.moved());
      }
      motion = null;
      const ranked = others.map((chat) => {
        const key = keyOfChat(chat);
        return { key, rank: freeRank(saved, key, chat.row.details, now) };
      });
      placeChats(freeDrop(ranked, at + (target.zone === "after" ? 1 : 0), source));
    },
    cancel: () => {
      clear();
      motion?.release();
      motion = null;
    },
  };
}

export function dragFlatRow(
  event: ReactPointerEvent<HTMLElement>,
  key: string,
  onDragging: (key: string | null) => void,
  reorder: FlatReorder,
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
      reorder.start(start.y);
      onDragging(key);
      document.documentElement.setAttribute("data-chat-drag", "");
      document.body.style.cursor = "grabbing";
      document.body.style.userSelect = "none";
      window.getSelection()?.removeAllRanges();
    }
    placed = reorder.hit(moveEvent.clientX, moveEvent.clientY);
    reorder.show(placed, moveEvent.clientX, moveEvent.clientY);
    target = !placed && toGrid ? gridDrop.hit(moveEvent.clientX, moveEvent.clientY, key) : null;
    gridDrop.show(target);
  };
  const stop = (dropping = false) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", escape, true);
    gridDrop.show(null);
    if (started && !(dropping && placed)) reorder.cancel();
    onDragging(null);
    document.documentElement.removeAttribute("data-chat-drag");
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
    if (placed) reorder.drop(placed);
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
