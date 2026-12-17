import { flushSync } from "react-dom";
import { DURATION, EASE_IN_OUT } from "../../lib/ease";

const SLOP = 5;
const EDGE = 40;
const MAX_SCROLL_STEP = 14;
const EASE = `cubic-bezier(${EASE_IN_OUT.join(", ")})`;

function slideMs() {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return 0;
  const scale = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--motion-scale"));
  return DURATION.slow * 1000 * (Number.isFinite(scale) ? scale : 1);
}

type Slot = { element: HTMLElement; left: number; width: number };

export type TabDrag = {
  /** The strip's scrolling row of tabs. */
  scroller: HTMLElement;
  /** Every tab that can trade places, in order; the dragged one among them. */
  tabs: HTMLElement[];
  dragged: HTMLElement;
  pressX: number;
  /** Once the pointer passes the slop: the tab is lifted. */
  onLift: () => void;
  /** The tab's new index among `tabs`, written once, after it lands. */
  onDrop: (index: number) => void;
  /** After a drop or a cancel, once every tab is back in the flow. */
  onEnd: () => void;
};

/**
 * Drags one Workspace tab along its strip: the tab follows the pointer, the tabs it passes slide aside to open its
 * place, and the new order is stored once, when it lands. Tabs are measured once, at pickup, in the strip's scrolled
 * coordinates, so a move reads no layout; holding the pointer near an edge keeps scrolling. Escape puts it back. A Force
 * Touch trackpad taps each time the tab passes another and when it lands somewhere new.
 */
export function startTabDrag({ scroller, tabs, dragged, pressX, onLift, onDrop, onEnd }: TabDrag) {
  const from = tabs.indexOf(dragged);
  if (from < 0) return;
  let lifted = false;
  let slots: Slot[] = [];
  let gap = 0;
  let self: Slot = { element: dragged, left: 0, width: 0 };
  let start = 0;
  let end = 0;
  let pressScroll = 0;
  let pointerX = pressX;
  let target = from;
  let frame = 0;
  let done = false;

  const lift = () => {
    lifted = true;
    const box = scroller.getBoundingClientRect();
    pressScroll = scroller.scrollLeft;
    slots = tabs.map((element) => {
      const rect = element.getBoundingClientRect();
      return { element, left: rect.left - box.left + pressScroll, width: rect.width };
    });
    self = slots[from] ?? self;
    start = slots[0]?.left ?? 0;
    const last = slots.at(-1);
    end = last ? last.left + last.width : 0;
    const second = slots[1];
    gap = second ? Math.max(0, second.left - start - (slots[0]?.width ?? 0)) : 0;
    for (const slot of slots) slot.element.style.willChange = "transform";
    dragged.style.zIndex = "1";
    document.documentElement.setAttribute("data-chat-drag", "");
    onLift();
  };

  const offset = () => {
    const shift = pointerX - pressX + scroller.scrollLeft - pressScroll;
    return Math.max(start - self.left, Math.min(end - self.width - self.left, shift));
  };

  const indexAt = (shift: number) => {
    const center = self.left + self.width / 2 + shift;
    return slots.filter((slot, index) => index !== from && slot.left + slot.width / 2 < center).length;
  };

  const shiftOf = (index: number, at: number) => {
    const room = self.width + gap;
    if (index < from && index >= at) return room;
    if (index > from && index <= at) return -room;
    return 0;
  };

  const place = (at: number, ms: number) => {
    slots.forEach((slot, index) => {
      if (index === from) return;
      slot.element.style.transition = ms ? `transform ${ms}ms ${EASE}` : "none";
      slot.element.style.transform = `translateX(${shiftOf(index, at)}px)`;
    });
  };

  const scrollStep = () => {
    const box = scroller.getBoundingClientRect();
    if (pointerX < box.left + EDGE) return -MAX_SCROLL_STEP * Math.min(1, (box.left + EDGE - pointerX) / EDGE);
    if (pointerX > box.right - EDGE) return MAX_SCROLL_STEP * Math.min(1, (pointerX - (box.right - EDGE)) / EDGE);
    return 0;
  };

  const tick = () => {
    frame = 0;
    if (done || !lifted) return;
    const step = scrollStep();
    if (step) scroller.scrollLeft += step;
    const shift = offset();
    dragged.style.transition = "none";
    dragged.style.transform = `translateX(${shift}px)`;
    const at = indexAt(shift);
    if (at !== target) {
      target = at;
      place(at, slideMs());
      window.milagreHaptics?.tap();
    }
    if (step) frame = requestAnimationFrame(tick);
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(tick);
  };

  const clear = () => {
    for (const slot of slots) {
      slot.element.style.transition = "";
      slot.element.style.transform = "";
      slot.element.style.willChange = "";
    }
    dragged.style.zIndex = "";
    document.documentElement.removeAttribute("data-chat-drag");
  };

  const settle = (at: number) => {
    const ms = slideMs();
    const others = slots.filter((_, index) => index !== from);
    const landing = others.slice(0, at).reduce((left, slot) => left + slot.width + gap, start);
    place(at, ms);
    dragged.style.transition = ms ? `transform ${ms}ms ${EASE}` : "none";
    dragged.style.transform = `translateX(${landing - self.left}px)`;
    window.setTimeout(() => {
      if (at !== from) {
        flushSync(() => onDrop(at));
        window.milagreHaptics?.tap();
      }
      clear();
      onEnd();
    }, ms);
  };

  const stop = (at: number | null) => {
    if (done) return;
    done = true;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", key, true);
    window.removeEventListener("blur", cancel);
    if (frame) cancelAnimationFrame(frame);
    if (!lifted) return;
    settle(at ?? from);
  };

  const move = (event: PointerEvent) => {
    pointerX = event.clientX;
    if (!lifted) {
      if (Math.abs(pointerX - pressX) < SLOP) return;
      lift();
    }
    schedule();
  };
  const up = (event: PointerEvent) => {
    if (lifted) {
      pointerX = event.clientX;
      target = indexAt(offset());
    }
    stop(target);
  };
  const cancel = () => stop(null);
  const key = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !lifted) return;
    event.preventDefault();
    event.stopPropagation();
    stop(null);
  };

  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("keydown", key, true);
  window.addEventListener("blur", cancel);
}
