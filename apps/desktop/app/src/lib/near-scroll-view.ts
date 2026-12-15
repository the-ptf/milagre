import { useCallback, useLayoutEffect, useRef, useState } from "react";

const MARGIN_PX = 800;
const PLACEHOLDER_ATTRIBUTE = "data-row-placeholder";
const HELD_CHECK_MS = 250;

type Watcher = (near: boolean, height: number) => void;
const watchers = new WeakMap<Element, Watcher>();
const observers = new WeakMap<Element, IntersectionObserver>();
const lastNear = new Map<string, boolean>();
let viewportObserver: IntersectionObserver | undefined;
let typicalHeight = 0;

function observerFor(root: Element | null) {
  const existing = root ? observers.get(root) : viewportObserver;
  if (existing) return existing;
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) watchers.get(entry.target)?.(entry.isIntersecting, entry.boundingClientRect.height);
    },
    { root, rootMargin: `${MARGIN_PX}px 0px` },
  );
  if (root) observers.set(root, observer);
  else viewportObserver = observer;
  return observer;
}

/**
 * Whether a row sits within `MARGIN_PX` of its scroller's visible part, so a long list mounts only the rows around what is
 * shown. `ref` goes on the row and on the placeholder that stands in for it; the placeholder keeps the row's last height
 * (`placeholder`), so the list's scroll height and the rows' positions stay where they were. A row moved to another
 * list starts as it last was under the same `key`, so it stays mounted (and focused) through the move, and a row holding
 * focus (a rename field, a keyboard user's row) stays mounted until focus leaves it.
 */
export function useNearScrollView(scroller: string, key: string, pinned: boolean) {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [near, setNearState] = useState(() => lastNear.get(key) ?? false);
  const setNear = useCallback(
    (next: boolean) => {
      lastNear.set(key, next);
      setNearState(next);
    },
    [key],
  );
  const height = useRef(0);
  useLayoutEffect(() => {
    if (!element) return;
    const isRow = !element.hasAttribute(PLACEHOLDER_ATTRIBUTE);
    const remember = (size: number) => {
      if (!isRow || size <= 0) return;
      height.current = size;
      typicalHeight = size;
    };
    const root = element.closest(scroller);
    const measure = () => {
      const box = element.getBoundingClientRect();
      if (box.width === 0 && box.height === 0) return;
      const view = root?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
      remember(box.height);
      setNear(box.bottom >= view.top - MARGIN_PX && box.top <= view.bottom + MARGIN_PX);
    };
    measure();
    const observer = observerFor(root);
    let held = 0;
    const release = () => {
      if (element.contains(document.activeElement)) return;
      window.clearInterval(held);
      held = 0;
      measure();
    };
    watchers.set(element, (isNear, size) => {
      remember(size);
      if (isNear || !element.contains(document.activeElement)) return setNear(isNear);
      if (!held) held = window.setInterval(release, HELD_CHECK_MS);
    });
    observer.observe(element);
    return () => {
      window.clearInterval(held);
      observer.unobserve(element);
      watchers.delete(element);
    };
  }, [element, scroller, setNear]);
  return {
    near: near || pinned,
    ref: setElement,
    placeholder: { [PLACEHOLDER_ATTRIBUTE]: "", "aria-hidden": true, style: { height: height.current || typicalHeight || 32 } } as const,
  };
}
