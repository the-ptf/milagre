import { useLayoutEffect, useState, type RefObject } from "react";

/** A composer floating over a scroller: keeps the dock's height in `--composer-dock` on the host, so the scroller can pad its end by it. Follows the dock element itself, so a dock that remounts (a view switch) is measured again. */
export function useDockHeight(host: RefObject<HTMLElement | null>, enabled = true) {
  const [dock, setDock] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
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
  }, [host, enabled, dock]);
  return setDock;
}
