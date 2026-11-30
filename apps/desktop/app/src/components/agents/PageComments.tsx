import { useEffect, useRef, useState } from "react";
import { CommentAdd01Icon, HighlighterIcon } from "@hugeicons/core-free-icons";
import { Icon } from "../primitives/Icon";
import { CommentCard, type CardControls } from "./CommentCard";
import type { DesignPin, PinControls } from "./comment-model";

export const RAIL_WIDTH = 300;
export const RAIL_GAP = 16;
/** The narrowest Artifact page that still gets its comments in a rail beside it; narrower, the open one is a bubble. */
export const RAIL_ROOM = 900;
const CARD_GAP = 10;

export type RailPin = DesignPin & { sent: boolean; number: number };

/**
 * Lays the cards out down the rail: each wants to sit level with its highlight or pin; the open one gets its spot and
 * the others are pushed above and below it so none overlap.
 */
export function railTops(cards: { key: string; want: number; height: number }[], open: string | null): Map<string, number> {
  const sorted = cards.toSorted((a, b) => a.want - b.want);
  const tops = sorted.map((card) => card.want);
  const pivot = Math.max(
    0,
    sorted.findIndex((card) => card.key === open),
  );
  for (let index = pivot + 1; index < sorted.length; index++) tops[index] = Math.max(tops[index]!, tops[index - 1]! + sorted[index - 1]!.height + CARD_GAP);
  for (let index = pivot - 1; index >= 0; index--) tops[index] = Math.min(tops[index]!, tops[index + 1]! - sorted[index]!.height - CARD_GAP);
  return new Map(sorted.map((card, index) => [card.key, tops[index]!] as const));
}

/** The Artifact page's comments beside it, each level with what it is about: text only until opened. */
export function CommentRail({ pins, wants, scale, comments }: { pins: RailPin[]; wants: Map<string, number>; scale: number; comments: PinControls }) {
  const cards = useRef(new Map<string, HTMLDivElement>());
  const [heights, setHeights] = useState<Record<string, number>>({});
  const [observer] = useState(
    () =>
      new ResizeObserver(() =>
        setHeights((current) => {
          const next = Object.fromEntries([...cards.current].map(([key, element]) => [key, element.offsetHeight]));
          const same = Object.keys(next).length === Object.keys(current).length && Object.keys(next).every((key) => next[key] === current[key]);
          return same ? current : next;
        }),
      ),
  );
  useEffect(() => () => observer.disconnect(), [observer]);
  const placed = pins.flatMap((pin) => {
    const want = wants.get(pin.key);
    return want === undefined ? [] : [{ key: pin.key, want: want * scale - 8, height: heights[pin.key] ?? 72 }];
  });
  const tops = railTops(placed, comments.open);
  const controls: CardControls = comments;
  return (
    <div
      data-slot="artifact-comment-rail"
      className="absolute inset-y-0 right-0 overflow-hidden bg-page shadow-hairline"
      style={{ width: RAIL_WIDTH + RAIL_GAP }}
    >
      {pins.map((pin) => {
        const top = tops.get(pin.key);
        const open = comments.open === pin.key;
        return (
          <div
            key={pin.key}
            ref={(element) => {
              const was = cards.current.get(pin.key);
              if (was && was !== element) observer.unobserve(was);
              if (element) {
                cards.current.set(pin.key, element);
                observer.observe(element);
              } else cards.current.delete(pin.key);
            }}
            data-slot="artifact-rail-card"
            data-open={open || undefined}
            onClick={(event) => {
              if (!open && !(event.target as Element).closest("textarea,button")) comments.onOpen(pin.key);
            }}
            className={`absolute right-2 rounded-card bg-surface p-2 transition-[top,transform,box-shadow] duration-base ease-enter motion-reduce:transition-none ${open ? "shadow-raised -translate-x-2" : "cursor-pointer shadow-card hover:shadow-raised"} ${top === undefined ? "pointer-events-none opacity-0" : ""}`}
            style={{ width: RAIL_WIDTH - 8, top: top ?? 0 }}
          >
            <CommentCard
              pin={pin}
              sent={pin.sent}
              compact={!open}
              label={`Comment on ${pin.design.title}`}
              comments={controls}
              onClose={() => {
                if (!pin.sent && !pin.text.trim() && !pin.images?.length) comments.onRemove(pin.key);
                comments.onOpen(null);
              }}
            />
          </div>
        );
      })}
    </div>
  );
}

/** Over text selected on the page: highlight it for the agent as it is, or with a comment. */
export function SelectionPill({
  left,
  top,
  below,
  onHighlight,
  onComment,
}: {
  left: number;
  top: number;
  below?: number;
  onHighlight: () => void;
  onComment: () => void;
}) {
  return (
    <div
      role="toolbar"
      aria-label="Selected text"
      data-slot="artifact-selection-pill"
      className={`absolute z-20 flex -translate-x-1/2 items-center gap-0.5 rounded-control bg-surface p-0.5 text-ink shadow-overlay ${below === undefined ? "-translate-y-full" : ""}`}
      style={{ left, top: below === undefined ? top - 8 : below + 8, animation: "pop-in 160ms cubic-bezier(0.23,1,0.32,1) backwards" }}
      onPointerDown={(event) => event.preventDefault()}
    >
      <button type="button" onClick={onHighlight} className="flex h-6 items-center gap-1.5 rounded-chip px-2 text-12 font-medium hover:bg-hover">
        <Icon icon={HighlighterIcon} size={14} />
        Highlight
      </button>
      <button type="button" onClick={onComment} className="flex h-6 items-center gap-1.5 rounded-chip px-2 text-12 font-medium hover:bg-hover">
        <Icon icon={CommentAdd01Icon} size={14} />
        Comment
        <span className="text-11 opacity-60">C</span>
      </button>
    </div>
  );
}
