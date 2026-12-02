/**
 * Frames run only near the viewport. A page can hold a hundred interactive designs, each its own document, and a phone
 * runs out of memory starting them all. While the page parses, `mvHold` takes each frame's `srcdoc` or `src` off the
 * element so nothing loads; `mvMount` puts it back or takes it off again as the canvas moves.
 *
 * Like `viewer.mjs`, the browser runs these functions from their source, so they use only browser globals and each other.
 */

export function mvHold(element) {
  const name = element.tagName === "IFRAME" ? "srcdoc" : "src";
  if (element.mvSource || !element.hasAttribute(name)) return;
  element.mvSource = { name, value: element.getAttribute(name) };
  element.removeAttribute(name);
}

export function mvMount(element, on) {
  const held = element?.mvSource;
  if (!held || on === element.hasAttribute(held.name)) return;
  if (on) element.setAttribute(held.name, held.value);
  else element.removeAttribute(held.name);
}

export function mvWatch() {
  const hold = (node) => {
    if (node.nodeType !== 1) return;
    for (const element of node.matches("iframe, img") ? [node] : node.querySelectorAll("iframe, img")) if (element.closest("#canvas")) mvHold(element);
  };
  const observer = new MutationObserver((records) => {
    for (const record of records) for (const node of record.addedNodes) hold(node);
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  return () => {
    for (const record of observer.takeRecords()) for (const node of record.addedNodes) hold(node);
    observer.disconnect();
    for (const element of document.querySelectorAll("#canvas iframe, #canvas img")) mvHold(element);
  };
}

export function mvLazy(view) {
  const { port, canvas, frames } = view;
  const limit = matchMedia("(hover: none)").matches ? 6 : 12;
  let timer = 0;
  let painted = 0;
  const mounted = (frame) => !frame.element?.mvSource || frame.element.hasAttribute(frame.element.mvSource.name);
  view.mount = (frame, on) => {
    mvMount(frame.element, on);
    frame.surface.classList.toggle("idle", !mounted(frame));
  };
  const update = (now = false) => {
    timer = 0;
    const width = port.clientWidth;
    const height = port.clientHeight;
    const settled = now || (performance.now() - painted > 120 && !("animating" in canvas.dataset));
    const live = [];
    for (const frame of frames) {
      if (!frame.element) continue;
      const box = view.box(frame);
      const left = view.x + box.x * view.scale;
      const top = view.y + box.y * view.scale;
      const shown = box.w * view.scale;
      const gapX = Math.max(0, left - width, -(left + shown)) / width;
      const gapY = Math.max(0, top - height, -(top + box.h * view.scale)) / height;
      const distance = Math.hypot(gapX, gapY);
      frame.fig.classList.toggle("tiny", shown < 72);
      if (!frame.live) {
        if (distance <= 1 && shown >= 16) view.mount(frame, true);
        else if (distance > 2 || shown < 8) view.mount(frame, false);
        continue;
      }
      const center = Math.hypot(left + shown / 2 - width / 2, top + (box.h * view.scale) / 2 - height / 2);
      live.push({ frame, distance, center, readable: distance <= 0.5 && shown >= 96 });
    }
    if (!settled) {
      timer = setTimeout(update, 80);
      return;
    }
    const keep = new Set(
      live
        .filter((entry) => entry.readable)
        .sort((a, b) => a.distance - b.distance || a.center - b.center)
        .slice(0, limit)
        .map((entry) => entry.frame),
    );
    if (view.active) keep.add(view.active);
    for (const { frame } of live) view.mount(frame, keep.has(frame));
  };
  view.refresh = () => {
    clearTimeout(timer);
    update(true);
  };
  view.painted = () => {
    painted = performance.now();
    if (!timer) timer = setTimeout(update, 60);
  };
  for (const frame of frames) if (frame.element) frame.surface.classList.toggle("idle", !mounted(frame));
}
