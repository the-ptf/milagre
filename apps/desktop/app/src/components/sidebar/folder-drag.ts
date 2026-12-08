import type { PointerEvent as ReactPointerEvent } from "react";
import { DRAG_THRESHOLD } from "./scope-drag";

export type FolderTarget = { key: string | null; edge: "before" | "after" | "inside" };

function targetAt(list: HTMLElement, x: number, y: number): FolderTarget | null {
  const row = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-sidebar-folder-item],[data-sidebar-folder-root]");
  if (!row || !list.contains(row)) return null;
  const key = row.dataset.sidebarFolderItem ?? null;
  if (row.hasAttribute("data-folder-header")) return { key, edge: "inside" };
  const rect = row.getBoundingClientRect();
  return { key, edge: y < rect.top + rect.height / 2 ? "before" : "after" };
}

export function dragFolderItem(
  event: ReactPointerEvent<HTMLElement>,
  preview: (target: FolderTarget | null) => void,
  finish: (target: FolderTarget | null) => void,
) {
  if (event.button !== 0) return;
  const list = event.currentTarget.closest<HTMLElement>("[data-folder-list]");
  if (!list) return;
  event.preventDefault();
  event.stopPropagation();
  const { clientX, clientY, pointerId } = event;
  let moved = false;
  const move = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    if (!moved && Math.hypot(e.clientX - clientX, e.clientY - clientY) < DRAG_THRESHOLD) return;
    moved = true;
    preview(targetAt(list, e.clientX, e.clientY));
  };
  const clear = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("blur", cancel);
    window.removeEventListener("keydown", keydown);
  };
  const end = (e: PointerEvent) => {
    if (pointerId !== e.pointerId) return;
    clear();
    if (moved) {
      const swallow = (click: MouseEvent) => {
        click.preventDefault();
        click.stopPropagation();
      };
      window.addEventListener("click", swallow, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener("click", swallow, true), 0);
    }
    finish(moved ? targetAt(list, e.clientX, e.clientY) : null);
  };
  const cancel = () => {
    clear();
    finish(null);
  };
  const keydown = (e: KeyboardEvent) => {
    if (e.key === "Escape") cancel();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("blur", cancel);
  window.addEventListener("keydown", keydown);
}
