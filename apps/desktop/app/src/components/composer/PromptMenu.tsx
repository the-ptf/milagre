import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { MentionRowIcon } from "../PromptChip";
import { ScrollArea } from "../primitives/ScrollArea";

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

/** The `/` and `@` menu above a prompt: grouped rows, a highlight that follows the keyboard, and room for a status line. */
export function PromptMenu({
  label,
  rows,
  active,
  engaged,
  mentions,
  groups,
  onActive,
  onEngaged,
  onPick,
  inside,
  footer,
}: {
  label: string;
  rows: readonly PromptMenuRow[];
  active: number;
  engaged: boolean;
  mentions: boolean;
  groups: boolean;
  onActive: (index: number) => void;
  onEngaged: (engaged: boolean) => void;
  onPick: (row: PromptMenuRow) => void;
  inside?: ReactNode;
  footer?: ReactNode;
}) {
  const rowRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [rowBox, setRowBox] = useState<{ top: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const target = rowRefs.current[active];
    if (target && engaged) target.scrollIntoView({ block: "nearest" });
    if (target) setRowBox({ top: target.offsetTop, height: target.offsetHeight });
  }, [active, engaged, rows]);
  return (
    <div
      data-picker-panel
      onMouseLeave={() => onEngaged(false)}
      className="absolute inset-x-0 bottom-full z-20 mb-2 rounded-card bg-surface p-1.5 shadow-raised"
      style={{
        animation: "pop-in 180ms cubic-bezier(0.23,1,0.32,1) backwards",
        transformOrigin: "bottom center",
      }}
    >
      <ScrollArea className="relative max-h-64" aria-label={label}>
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 rounded-inline bg-hover-2"
          style={{
            top: rowBox?.top ?? 0,
            height: rowBox?.height ?? 0,
            opacity: rowBox && engaged ? 1 : 0,
            transition: "top 220ms cubic-bezier(0.23,1,0.32,1), height 220ms cubic-bezier(0.23,1,0.32,1), opacity 150ms ease",
          }}
        />
        {rows.map((row, index) => {
          const showGroup = groups && row.group && row.group !== rows[index - 1]?.group;
          return (
            <Fragment key={row.key}>
              {showGroup && (
                <div data-skill-group={row.group} className="px-2 pt-2 pb-1 text-10 font-semibold uppercase tracking-wide text-ink-3">
                  {row.group}
                </div>
              )}
              <button
                type="button"
                ref={(element) => {
                  rowRefs.current[index] = element;
                }}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => {
                  onActive(index);
                  onEngaged(true);
                }}
                onClick={() => onPick(row)}
                title={row.path ?? row.desc}
                className="relative z-10 flex h-8 w-full items-center gap-2 rounded-inline px-2 text-left focus-visible:-outline-offset-2"
              >
                {mentions && <MentionRowIcon row={row} />}
                <span className="max-w-[45%] shrink-0 truncate text-13 font-medium text-ink">{row.name}</span>
                <span className="min-w-0 flex-1 truncate text-12 text-ink-3">{row.desc}</span>
                {row.source && <span className="shrink-0 text-11 text-ink-3">{row.source}</span>}
              </button>
            </Fragment>
          );
        })}
        {inside}
      </ScrollArea>
      {footer}
    </div>
  );
}
