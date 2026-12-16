(() => {
  const bounds = function bounds(el) {
  return el === document.documentElement
    ? { left: -scrollX, top: -scrollY, width: Math.max(innerWidth, el.scrollWidth), height: Math.max(innerHeight, el.scrollHeight) }
    : el.getBoundingClientRect();
};
  const pins = [];
  let layer = window.__milagrePins;
  if (!layer) {
    const host = document.createElement("milagre-pins");
    host.style.cssText = "position:fixed;inset:0;z-index:2147483646;display:block;pointer-events:none;";
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `<style>
      :host{all:initial}
      .pin{position:fixed;width:24px;height:24px;border-radius:0 12px 12px 12px;box-shadow:0 0 0 1.5px #fff,0 1px 3px rgb(0 0 0/.3);color:#fff;font:600 11px/24px -apple-system,system-ui,sans-serif;text-align:center;pointer-events:auto;cursor:default;display:none}
      .pin svg{width:12px;height:12px;margin-top:5px}
      .tip{position:fixed;display:none;box-sizing:border-box;max-width:min(260px,calc(100vw - 8px));padding:7px 10px;border-radius:10px;background:#fff;color:#1c222b;border:1px solid #e0e1e3;box-shadow:0 4px 16px rgb(0 0 0/.12);font:400 12px/16px -apple-system,system-ui,sans-serif;white-space:pre-wrap;overflow-wrap:anywhere;pointer-events:none}
      .tip .text{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:8;overflow:hidden}
      .tip b{display:block;font-weight:500;color:__GREEN__;margin-top:3px}
      .tip i{display:block;font-style:normal;color:#6b7280;margin-top:3px}
    </style><div class="tip"></div>`;
    const tip = root.querySelector(".tip");
    let items = [];
    let frame = 0, lastPositions = "";
    const place = () => {
      frame = 0;
      const positions = [];
      for (const item of items) {
        let el = null;
        try { el = document.querySelector(item.pin.selector); } catch {}
        const r = el ? bounds(el) : null;
        if (!r || (!r.width && !r.height)) { item.node.style.display = "none"; continue; }
        item.node.style.display = item.pin.hide ? "none" : "block";
        const point = item.pin.point;
        const x = point ? r.left + point.x * r.width : r.left + r.width - 12;
        const y = point ? r.top + point.y * r.height : r.top - 4;
        // An explicit point stays exactly where it was placed. Older comments without a point sit above the element.
        const top = !point && r.height <= 48 ? r.top : y;
        if (point && (x < 0 || x > innerWidth || y < 0 || y > innerHeight)) { item.node.style.display = "none"; continue; }
        item.node.style.left = Math.min(innerWidth - 24, Math.max(2, x + item.offset * 24)) + "px";
        item.node.style.top = Math.min(innerHeight - 24, Math.max(2, top)) + "px";
        positions.push({ id: item.pin.id, x, y: top, width: innerWidth, height: innerHeight });
      }
      const key = JSON.stringify(positions);
      if (key !== lastPositions) { lastPositions = key; window.__milagrePinPositions?.(positions); }
    };
    const schedule = () => { if (!frame && items.length) frame = requestAnimationFrame(place); };
    addEventListener("scroll", schedule, true);
    addEventListener("resize", schedule);
    new MutationObserver(schedule).observe(document.documentElement, { subtree: true, childList: true, attributes: true });
    layer = window.__milagrePins = {
      hidden: false,
      set(next, colors) {
        tip.style.display = "none";
        for (const item of items) item.node.remove();
        const seen = new Map();
        items = next.map((pin) => {
          const offset = pin.point ? 0 : (seen.get(pin.selector) ?? 0);
          seen.set(pin.selector, offset + 1);
          const node = document.createElement("div");
          node.className = "pin";
          node.style.background = pin.state === "resolved" ? colors.green : pin.state === "open" ? colors.ink : colors.accent;
          node.style.color = pin.state === "pending" ? "#fff" : colors.onInk;
          node.textContent = String(pin.n);
          node.setAttribute("role", "button");
          node.setAttribute("aria-label", "Comment " + pin.n + ": " + pin.text);
          node.addEventListener("pointerenter", () => {
            if (window.__milagrePinTap) return;
            const text = document.createElement("span");
            text.className = "text";
            text.textContent = pin.text;
            tip.replaceChildren(text);
            if (pin.note) { const note = document.createElement("b"); note.textContent = "Resolved · " + pin.note; tip.append(note); }
            else if (pin.state === "open") { const wait = document.createElement("i"); wait.textContent = "Sent · waiting on the agent"; tip.append(wait); }
            const r = node.getBoundingClientRect();
            tip.style.display = "block";
            const right = r.right + 6 + tip.offsetWidth <= innerWidth - 4;
            tip.style.left = Math.max(4, right ? r.right + 6 : r.left - 6 - tip.offsetWidth) + "px";
            tip.style.top = Math.max(4, Math.min(innerHeight - tip.offsetHeight - 4, r.top)) + "px";
          });
          node.addEventListener("pointerleave", () => { tip.style.display = "none"; });
          // The phone's view opens a tapped pin's comment in its own box.
          node.addEventListener("click", (event) => {
            if (!window.__milagrePinTap) return;
            event.preventDefault();
            event.stopPropagation();
            tip.style.display = "none";
            window.__milagrePinTap(pin.id ?? String(pin.n));
          });
          root.append(node);
          return { pin, node, offset };
        });
        host.style.display = items.length && !this.hidden ? "block" : "none";
        if (items.length && !host.isConnected) (document.body || document.documentElement).append(host);
        place();
      },
      hide(hidden) { this.hidden = hidden; tip.style.display = "none"; host.style.display = items.length && !hidden ? "block" : "none"; },
    };
  }
  layer.set(pins, {"accent":"__ACCENT__","green":"__GREEN__","ink":"__INK__","onInk":"__ON_INK__"});
  return pins.length;
})()