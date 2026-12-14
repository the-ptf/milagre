import { DURATION, EASE_OUT } from "../../lib/ease";

const SETTLE_WAIT_MS = 500;
const EASE = `cubic-bezier(${EASE_OUT.join(", ")})`;

function duration() {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return 0;
  const scale = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--motion-scale"));
  return DURATION.base * 1000 * (Number.isFinite(scale) ? scale : 1);
}

const owners = new WeakMap<HTMLElement, object>();
const owns = (row: HTMLElement, drag: object) => owners.get(row) === drag;

function claim(rows: Iterable<HTMLElement>, drag: object, keep: HTMLElement | null) {
  for (const row of rows) {
    owners.set(row, drag);
    if (row !== keep) delete row.dataset.lifted;
  }
}

/**
 * Free order's drag motion over one list of Chat rows: the dragged row follows the pointer and the rows it passes
 * slide aside to open its gap. Rows are measured once, at pickup, against `frame` (an element that does not move with
 * them). `rowAt` reads where rows are drawn once their slide ends, and the open gap answers "gap": the drop target
 * stays what it was, so a row sliding away from the pointer never flips the target back.
 */
export type ReorderMotion = {
  /** The row drawn at `y` (viewport) and where in it (0 top, 1 bottom); "gap" over the open gap; null off the list. */
  rowAt: (y: number) => { row: HTMLElement; at: number } | "gap" | null;
  /** The gap a drop before or after `row` opens: an index among the other rows. */
  gapAt: (row: HTMLElement, zone: "before" | "after") => number | null;
  /** `y` lifts the dragged row to the pointer (null sets it back in its place); `gap` opens there (null closes it, "keep" leaves it). */
  show: (y: number | null, gap: number | null | "keep") => void;
  /** Whether `x`, `y` (viewport) is over this list's rows. */
  holds: (x: number, y: number) => boolean;
  /** Where the row is drawn once its slide ends (viewport top); null for a row outside this list. */
  top: (row: HTMLElement) => number | null;
  /** Whether the open gap puts the dragged row somewhere new. */
  moved: () => boolean;
  /** Eases every row back to its place: a drag that changes nothing. */
  release: () => void;
  /** Hands the rows back to the pointer; `settleRows` takes over the motion. */
  end: () => void;
};

export function reorderMotion(frame: HTMLElement, rows: HTMLElement[], dragged: HTMLElement, pressY: number): ReorderMotion {
  const drag = {};
  claim(rows, drag, null);
  for (const row of rows) {
    row.style.transition = "none";
    row.style.transform = "";
  }
  const origin = () => frame.getBoundingClientRect().top;
  const base = origin();
  const boxes = rows.map((row) => {
    const rect = row.getBoundingClientRect();
    return { row, top: rect.top - base, height: rect.height };
  });
  const from = boxes.findIndex((box) => box.row === dragged);
  const own = boxes[from]!;
  const others = boxes.filter((box) => box.row !== dragged);
  const grab = pressY - (base + own.top);
  const neighbour = boxes[from + 1] ?? boxes[from - 1];
  const spacing = neighbour ? Math.max(0, Math.abs(neighbour.top - own.top) - (neighbour.top > own.top ? own.height : neighbour.height)) : 0;
  const step = own.height + spacing;
  const shiftMs = duration();
  frame.dataset.reordering = "";
  for (const box of others) box.row.style.transition = `transform ${shiftMs}ms ${EASE}`;

  function lift(y: number | null) {
    if (y === null) {
      if (dragged.dataset.lifted === undefined) return;
      dragged.style.transition = `transform ${shiftMs}ms ${EASE}`;
      dragged.style.transform = "";
      delete dragged.dataset.lifted;
      return;
    }
    dragged.dataset.lifted = "";
    dragged.style.transition = "none";
    dragged.style.transform = `translateY(${y - grab - (origin() + own.top)}px)`;
  }

  let open = from;
  const shiftOf = (at: number) => (at >= from && at < open ? -step : at < from && at >= open ? step : 0);
  const drawn = (box: (typeof boxes)[number]) => box.top + (box === own ? 0 : shiftOf(others.indexOf(box)));
  const span = { top: boxes[0]!.top, bottom: boxes.at(-1)!.top + boxes.at(-1)!.height + spacing };

  function show(y: number | null, gap: number | null | "keep") {
    lift(y);
    if (gap !== "keep") open = gap ?? from;
    others.forEach((box, at) => {
      const shift = shiftOf(at);
      box.row.style.transform = shift ? `translateY(${shift}px)` : "";
    });
  }

  return {
    show,
    moved: () => open !== from,
    rowAt(y) {
      const at = y - origin();
      const box = others.find((item) => at >= drawn(item) && at < drawn(item) + item.height + spacing);
      if (box) return { row: box.row, at: (at - drawn(box)) / box.height };
      return at >= span.top && at < span.bottom ? "gap" : null;
    },
    holds(x, y) {
      const box = frame.getBoundingClientRect();
      const at = y - box.top;
      return x >= box.left && x <= box.right && at >= span.top && at < span.bottom;
    },
    gapAt(row, zone) {
      const at = others.findIndex((box) => box.row === row);
      return at === -1 ? null : at + (zone === "after" ? 1 : 0);
    },
    top(row) {
      const box = boxes.find((item) => item.row === row);
      return box ? origin() + drawn(box) : null;
    },
    end() {
      delete frame.dataset.reordering;
    },
    release() {
      delete frame.dataset.reordering;
      show(null, null);
      window.setTimeout(() => {
        for (const box of boxes) if (owns(box.row, drag) && !box.row.style.transform) box.row.style.transition = "";
      }, shiftMs + 40);
    },
  };
}

const isRow = (node: Node) => node instanceof HTMLElement && (node.matches("[data-chat-id]") || !!node.querySelector("[data-chat-id]"));

/**
 * Lands a drop without a jump. Notes where every row is drawn at the drop, keeps drawing them there until React moves
 * them into the new order (or, when `moves` is false, at once), then eases each from there into its new place, the
 * dropped row keeping its lift until it lands. Runs in the mutation's microtask, before the new order is painted.
 */
export function settleRows(list: HTMLElement, dragged: HTMLElement | null, moves: boolean) {
  const drawn = new Map([...list.querySelectorAll<HTMLElement>("[data-chat-id]")].map((row) => [row, row.getBoundingClientRect().top]));
  const drag = {};
  claim(drawn.keys(), drag, dragged);
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    observer.disconnect();
    window.clearTimeout(timer);
    const rows = [...drawn.keys()].filter((row) => row.isConnected && owns(row, drag));
    for (const row of rows) {
      row.style.transition = "none";
      row.style.transform = "";
    }
    const moved = rows.filter((row) => {
      const delta = drawn.get(row)! - row.getBoundingClientRect().top;
      if (Math.abs(delta) < 0.5) return false;
      row.style.transform = `translateY(${delta}px)`;
      return true;
    });
    const ms = duration();
    void list.offsetHeight;
    for (const row of moved) {
      row.style.transition = `transform ${ms}ms ${EASE}`;
      row.style.transform = "";
    }
    const land = () => {
      for (const row of rows) if (owns(row, drag) && !row.style.transform) row.style.transition = "";
      if (dragged && owns(dragged, drag)) delete dragged.dataset.lifted;
    };
    if (moved.length && ms) window.setTimeout(land, ms + 40);
    else land();
  };
  const observer = new MutationObserver((records) => {
    if (records.some((record) => [...record.addedNodes].some(isRow))) run();
  });
  observer.observe(list, { childList: true, subtree: true });
  const timer = window.setTimeout(run, moves ? SETTLE_WAIT_MS : 0);
}
