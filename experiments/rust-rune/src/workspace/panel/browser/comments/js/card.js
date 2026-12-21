(() => new Promise((resolve) => {
  const args = __ARGS__;
  window.__milagreCard?.cancel();
  const bounds = (el) =>
    el === document.documentElement
      ? { left: -scrollX, top: -scrollY, width: Math.max(innerWidth, el.scrollWidth), height: Math.max(innerHeight, el.scrollHeight) }
      : el.getBoundingClientRect();
  const c = args.colors;
  const host = document.createElement("milagre-card");
  host.style.cssText = "position:fixed;inset:0;z-index:2147483647;display:block;pointer-events:none;";
  const root = host.attachShadow({ mode: "closed" });
  root.innerHTML = `<style>
    :host{all:initial}
    .card{position:fixed;box-sizing:border-box;width:288px;padding:8px;border-radius:3px 10px 10px 10px;background:${c.surface};color:${c.ink};box-shadow:${c.shadow};font:400 13px/20px -apple-system,system-ui,sans-serif;pointer-events:auto;display:flex;flex-direction:column;gap:8px}
    .head{display:flex;align-items:center;gap:2px;padding-left:4px}
    .who{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;color:${c.ink3}}
    .who b{font-size:12px;font-weight:500;color:${c.ink};margin-right:6px}
    .close{all:unset;box-sizing:border-box;width:24px;height:24px;border-radius:6px;display:grid;place-items:center;cursor:pointer;color:${c.ink3}}
    .close:hover{background:${c.hover};color:${c.ink}}
    .body{padding:0 4px;white-space:pre-wrap;overflow-wrap:anywhere}
    .note{padding:0 4px;font-size:12px;color:${c.green}}
    .wait{padding:0 4px;font-size:12px;color:${c.ink3}}
    .error{padding:0 4px;font-size:11px;color:${c.red}}
    .write{display:flex;align-items:flex-end;gap:8px;padding-left:4px}
    textarea{all:unset;box-sizing:border-box;flex:1;min-width:0;field-sizing:content;min-height:20px;max-height:160px;overflow-y:auto;resize:none;white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;color:${c.ink}}
    textarea::placeholder{color:${c.ink3}}
    .keep{all:unset;box-sizing:border-box;width:20px;height:20px;margin-bottom:1px;border-radius:50%;display:grid;place-items:center;flex:none;background:${c.field};color:${c.ink4};cursor:default}
    .keep.ready{background:${c.ink};color:${c.onInk};cursor:pointer}
    .keep svg{width:12px;height:12px;transition:transform .15s}
    .keep.send svg{transform:rotate(90deg)}
  </style><div class="card" role="dialog"></div>`;
  const card = root.querySelector(".card");
  card.setAttribute("aria-label", args.label);
  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const svg = (path) => {
    const wrap = document.createElement("span");
    wrap.style.display = "contents";
    wrap.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
    return wrap.firstChild;
  };
  let area = null;
  const finish = (action, text) => {
    removeEventListener("pointerdown", onOutside, true);
    removeEventListener("keydown", onKey, true);
    removeEventListener("resize", place, true);
    removeEventListener("scroll", place, true);
    removeEventListener("pagehide", cancel, true);
    host.remove();
    if (window.__milagreCard === handle) delete window.__milagreCard;
    resolve({ id: args.id, action, text: text === undefined ? args.text : text });
  };
  const cancel = () => finish("close");
  let input = null;
  let ready = () => false;
  const written = () => (input ? input.value : args.text);
  if (args.sent) {
    const head = make("div", "head");
    const who = make("span", "who");
    who.append(make("b", "", "You"), document.createTextNode(args.ago));
    const close = make("button", "close");
    close.type = "button";
    close.setAttribute("aria-label", "Close");
    close.append(svg('<path d="M18 6 6 18M6 6l12 12"/>'));
    close.addEventListener("click", () => finish("close"));
    head.append(who, close);
    card.append(head, make("div", "body", args.text));
    if (args.note !== undefined) card.append(make("div", "note", "Resolved · " + args.note));
    else card.append(make("div", "wait", "Sent · waiting on the agent"));
  } else {
    if (args.error) card.append(make("div", "error", args.error));
    const write = make("div", "write");
    input = document.createElement("textarea");
    input.rows = 1;
    input.value = args.text;
    input.placeholder = "Add a comment";
    input.setAttribute("aria-label", args.label);
    const keep = make("button", "keep");
    keep.type = "button";
    keep.setAttribute("aria-label", "Keep as a draft");
    keep.append(svg('<path d="M12 19V5M5 12l7-7 7 7"/>'));
    ready = () => !!input.value.trim();
    const sync = () => {
      keep.classList.toggle("ready", ready());
      place();
    };
    input.addEventListener("input", sync);
    keep.addEventListener("click", () => ready() && finish("keep", input.value));
    write.append(input, keep);
    card.append(write);
    root.addEventListener("keydown", (event) => event.stopPropagation());
    input.addEventListener("keydown", (event) => {
      if (event.isComposing) return;
      if (event.key === "Enter") {
        if (event.shiftKey && !(event.metaKey || event.ctrlKey)) return;
        event.preventDefault();
        if (!ready()) return;
        finish(event.metaKey || event.ctrlKey ? "send" : "keep", input.value);
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        finish("close", input.value);
      }
    });
    input.addEventListener("keyup", (event) => {
      const quick = event.metaKey || event.ctrlKey;
      keep.classList.toggle("send", quick && ready());
    });
    sync();
  }
  const anchor = () => {
    let el = null;
    try { el = document.querySelector(args.selector); } catch {}
    const r = el ? bounds(el) : null;
    if (!r || (!r.width && !r.height)) return null;
    if (args.area) return { x: args.area.x + args.area.width + 6, y: args.area.y };
    const point = args.point;
    return { x: r.left + (point ? point.x : 0.5) * r.width, y: point || r.height > 48 ? r.top + (point ? point.y : 0.5) * r.height : r.top };
  };
  function place() {
    const at = anchor();
    if (!at) return;
    const width = card.offsetWidth || 288, height = card.offsetHeight || 40;
    const left = Math.max(8, Math.min(at.x, innerWidth - width - 8));
    const top = Math.max(8, Math.min(at.y, innerHeight - height - 8));
    card.style.left = left + "px";
    card.style.top = top + "px";
  }
  const onOutside = (event) => {
    if (event.composedPath().includes(host)) return;
    finish("close", written());
  };
  const onKey = (event) => {
    if (event.key !== "Escape" || event.defaultPrevented || !args.sent) return;
    event.preventDefault();
    finish("close");
  };
  addEventListener("pointerdown", onOutside, true);
  addEventListener("keydown", onKey, true);
  addEventListener("resize", place, true);
  addEventListener("scroll", place, true);
  addEventListener("pagehide", cancel, true);
  const handle = { cancel: () => finish("close", written()), submit: (action) => finish(ready() || args.sent ? action : "close", written()) };
  window.__milagreCard = handle;
  (document.body || document.documentElement).append(host);
  place();
  if (input) input.focus();
}))()
