import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { PromptEditorHandle } from "../PromptEditor";
import { MentionRowIcon } from "../PromptChip";
import { ScrollArea } from "../primitives/ScrollArea";

const TraySlot = createContext<HTMLDivElement | "composer" | null | undefined>(undefined);

/**
 * Where the `/` and `@` menus of the prompts inside go: `docked` above the whole frame, `composer` over whatever sits
 * on top of the prompt (the new-Chat Worktree and issue pickers, queued messages) without moving it, `hidden` nowhere.
 */
export function PromptMenuFrame({
  placement = "docked",
  children,
  ...surface
}: HTMLAttributes<HTMLDivElement> & { placement?: "docked" | "composer" | "hidden" }) {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const tray = placement === "hidden" ? null : placement === "composer" ? "composer" : slot;
  return (
    <TraySlot.Provider value={tray}>
      <div className="prompt-menu-frame relative">
        {placement === "docked" && <div ref={setSlot} data-tray-slot />}
        <div {...surface}>{children}</div>
      </div>
    </TraySlot.Provider>
  );
}

export type PromptMenuRow = {
  key: string;
  name: string;
  desc: string;
  group?: string;
  source?: string;
  path?: string;
  chatId?: number;
  computer?: string;
  project?: string;
};

/**
 * The `/` and `@` menu above a prompt: one row per item and one highlight on the selected row, the first as soon as the
 * menu opens, so Enter or Tab picks it right away. Arrows and the pointer move it; leaving the menu keeps it where it was.
 */
export function PromptMenu({
  label,
  rows,
  editor,
  selection,
  mentions,
  onPick,
  inside,
  footer,
}: {
  label: string;
  rows: readonly PromptMenuRow[];
  editor: RefObject<PromptEditorHandle | null>;
  selection: { selected: number; select: (index: number) => void };
  mentions: boolean;
  onPick: (row: PromptMenuRow) => void;
  inside?: ReactNode;
  footer?: ReactNode;
}) {
  const slot = useContext(TraySlot);
  const listId = useId();
  const listRef = useRef<HTMLElement>(null);
  const rowRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [rowBox, setRowBox] = useState<{ top: number; height: number } | null>(null);
  const selected = rows.length ? selection.selected : -1;
  useEffect(() => {
    const input = editor.current?.root;
    if (!input || !listRef.current) return;
    input.setAttribute("aria-controls", listId);
    input.setAttribute("aria-autocomplete", "list");
    if (selected >= 0) input.setAttribute("aria-activedescendant", `${listId}-${selected}`);
    return () => {
      input.removeAttribute("aria-controls");
      input.removeAttribute("aria-autocomplete");
      input.removeAttribute("aria-activedescendant");
    };
  }, [editor, listId, selected, slot]);
  useLayoutEffect(() => {
    const target = rowRefs.current[selected];
    const list = listRef.current;
    if (!target || !list) {
      setRowBox(null);
      return;
    }
    setRowBox({ top: target.offsetTop, height: target.offsetHeight });
    // Only the list scrolls: scrollIntoView would also move the transcript or the window when the menu is clipped.
    if (selected === 0) list.scrollTop = 0;
    else if (target.offsetTop < list.scrollTop) list.scrollTop = target.offsetTop;
    else if (target.offsetTop + target.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = target.offsetTop + target.offsetHeight - list.clientHeight;
  }, [selected, rows, slot]);
  if (slot === null) return null;
  const panel = (
    <div
      data-picker-panel
      data-prompt-menu={mentions ? "at" : "slash"}
      data-prompt-tray={slot ? (slot === "composer" ? "composer" : "docked") : undefined}
      className={
        slot
          ? "rounded-t-window bg-surface px-1.5 pt-1.5 pb-5 shadow-raised"
          : "absolute inset-x-0 bottom-full z-40 mb-2 rounded-card bg-surface p-1.5 shadow-raised"
      }
    >
      <ScrollArea ref={listRef} role="listbox" id={listId} className="relative max-h-72" aria-label={label}>
        <span
          aria-hidden
          data-prompt-menu-highlight
          className="pointer-events-none absolute inset-x-0 rounded-control bg-hover-2"
          style={{
            top: rowBox?.top ?? 0,
            height: rowBox?.height ?? 0,
            opacity: rowBox ? 1 : 0,
            transition: "top 180ms cubic-bezier(0.23,1,0.32,1), height 180ms cubic-bezier(0.23,1,0.32,1), opacity 120ms ease",
          }}
        />
        {rows.map((row, index) => {
          const current = index === selected;
          return (
            <button
              key={row.key}
              type="button"
              role="option"
              id={`${listId}-${index}`}
              aria-selected={current}
              data-active={current || undefined}
              tabIndex={-1}
              ref={(element) => {
                rowRefs.current[index] = element;
              }}
              onMouseDown={(event) => event.preventDefault()}
              onPointerMove={() => {
                if (!current) selection.select(index);
              }}
              onClick={() => onPick(row)}
              title={row.path ?? row.desc}
              className="relative z-10 flex h-8 w-full items-center gap-2.5 rounded-control px-2 text-left text-13 focus-visible:-outline-offset-2"
            >
              {mentions && <MentionRowIcon row={row} />}
              <span data-row-name className="max-w-[60%] shrink-0 truncate font-medium text-ink">
                {row.name}
              </span>
              <span className={`min-w-0 flex-1 truncate ${current ? "text-ink-2" : "text-ink-3"}`}>{row.desc}</span>
              {row.source && <span className="shrink-0 text-11 text-ink-3">{row.source}</span>}
            </button>
          );
        })}
        {inside}
      </ScrollArea>
      {footer}
    </div>
  );
  return slot && slot !== "composer" ? createPortal(panel, slot) : panel;
}
