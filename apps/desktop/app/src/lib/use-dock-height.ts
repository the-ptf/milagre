import { useLayoutEffect, useRef, type RefObject } from "react";

/** A composer floating over a scroller: keeps the dock's height in `--composer-dock` on the host, so the scroller can pad its end by it. */
export function useDockHeight(host: RefObject<HTMLElement | null>, enabled = true) {
  const dockRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const dock = dockRef.current;
    const node = host.current;
    if (!enabled || !dock || !node) return;
    const update = () => node.style.setProperty("--composer-dock", `${Math.ceil(dock.getBoundingClientRect().height)}px`);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(dock);
    return () => {
      observer.disconnect();
      node.style.removeProperty("--composer-dock");
    };
  }, [host, enabled]);
  return dockRef;
}
