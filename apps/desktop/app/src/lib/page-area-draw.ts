/** A box drawn on a page, as fractions of its viewport. */
export type DrawnArea = { x: number; y: number; width: number; height: number };

export const HOLD_MS = 300;
const MIN_SIZE = 8;
const SLOP = 6;

/**
 * Runs beside the element picker (`pagePickScript`) and evaluates to the box drawn by pressing on the picker's layer,
 * holding still for HOLD_MS, then dragging; null when cancelled. A press released sooner, or a box smaller than
 * MIN_SIZE, stays the picker's click. Drawing ends the picker, which then resolves to undefined.
 */
export function pageAreaDrawScript(color: string) {
  return `(() => new Promise((resolve) => {
  window.__milagreArea?.cancel();
  const host = document.createElement("milagre-area");
  host.style.cssText = "position:fixed;inset:0;z-index:2147483647;display:block;pointer-events:none;";
  const root = host.attachShadow({ mode: "closed" });
  root.innerHTML = \`<style>:host{all:initial}.box{position:fixed;box-sizing:border-box;border:1.5px dashed ${color};border-radius:4px;background:color-mix(in srgb, ${color} 10%, transparent)}</style><div class="box"></div>\`;
  const box = root.querySelector(".box");
  let down = null, timer = 0, drawing = false, swallow = false;
  const picker = () => document.querySelector("milagre-pick");
  const rect = (to) => {
    const left = Math.max(0, Math.min(down.x, to.x)), top = Math.max(0, Math.min(down.y, to.y));
    const right = Math.min(innerWidth, Math.max(down.x, to.x)), bottom = Math.min(innerHeight, Math.max(down.y, to.y));
    return { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
  };
  const paint = (to) => {
    const r = rect(to);
    Object.assign(box.style, { left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
  };
  const stopDrawing = () => {
    drawing = false;
    host.remove();
    const layer = picker();
    if (layer) layer.style.opacity = "";
  };
  const stop = (event) => { event.preventDefault(); event.stopImmediatePropagation(); };
  const onDown = (event) => {
    clearTimeout(timer);
    down = null;
    if (event.button !== 0 || event.target !== picker()) return;
    down = { x: event.clientX, y: event.clientY, id: event.pointerId };
    timer = setTimeout(() => {
      const layer = picker();
      if (!down || !layer) return;
      drawing = true;
      try { layer.setPointerCapture(down.id); } catch {}
      layer.style.opacity = "0";
      paint(down);
      (document.body || document.documentElement).append(host);
    }, ${HOLD_MS});
  };
  const onMove = (event) => {
    if (!down) return;
    if (drawing) { stop(event); paint({ x: event.clientX, y: event.clientY }); return; }
    if (Math.abs(event.clientX - down.x) + Math.abs(event.clientY - down.y) > ${SLOP}) { clearTimeout(timer); down = null; }
  };
  const onUp = (event) => {
    clearTimeout(timer);
    if (!down || !drawing) { down = null; return; }
    const r = rect({ x: event.clientX, y: event.clientY });
    down = null;
    stopDrawing();
    if (r.width < ${MIN_SIZE} || r.height < ${MIN_SIZE}) return;
    stop(event);
    swallow = true;
    finish({ x: r.left / innerWidth, y: r.top / innerHeight, width: r.width / innerWidth, height: r.height / innerHeight });
    window.__milagrePick?.replace?.();
  };
  const onClick = (event) => { if (swallow) { swallow = false; stop(event); } };
  const listeners = [["pointerdown", onDown], ["pointermove", onMove], ["pointerup", onUp], ["pointercancel", () => { clearTimeout(timer); down = null; stopDrawing(); }]];
  const finish = (value) => {
    clearTimeout(timer);
    for (const [name, listener] of listeners) removeEventListener(name, listener, true);
    removeEventListener("pagehide", cancel, true);
    if (drawing) stopDrawing();
    if (window.__milagreArea === handle) delete window.__milagreArea;
    setTimeout(() => removeEventListener("click", onClick, true), 0);
    resolve(value);
  };
  const cancel = () => finish(null);
  for (const [name, listener] of listeners) addEventListener(name, listener, true);
  addEventListener("click", onClick, true);
  addEventListener("pagehide", cancel, true);
  const handle = { cancel };
  window.__milagreArea = handle;
}))()`;
}

export const PAGE_AREA_CANCEL = "window.__milagreArea?.cancel(); true";
