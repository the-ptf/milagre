import { useEffect, useState } from "react";

const topModal = () => [...document.querySelectorAll("dialog")].findLast((dialog) => dialog.open && dialog.matches(":modal")) ?? null;

/**
 * A manual popover that stays above every modal dialog: it moves into the topmost open one, where the dialog's
 * inertness doesn't reach it, and back to the body when the dialogs close. The element keeps its identity, so a
 * portal into it keeps its React state.
 */
export function useTopLayerHost(shown: boolean, attrs: Record<`data-${string}`, string>, className: string) {
  const [host] = useState(() => {
    const element = document.createElement("div");
    element.popover = "manual";
    element.dataset.popoverHost = "";
    for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
    element.className = className;
    return element;
  });
  useEffect(() => {
    if (!shown) {
      host.remove();
      return;
    }
    let frame = 0;
    const place = () => {
      frame = 0;
      const parent = topModal() ?? document.body;
      if (host.parentElement !== parent) parent.append(host);
      if (!host.matches(":popover-open")) host.showPopover();
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(place);
    };
    place();
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["open"] });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      host.remove();
    };
  }, [shown, host]);
  return host;
}
