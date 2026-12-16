(() => new Promise((resolve) => {
  const bounds = function bounds(el) {
  return el === document.documentElement
    ? { left: -scrollX, top: -scrollY, width: Math.max(innerWidth, el.scrollWidth), height: Math.max(innerHeight, el.scrollHeight) }
    : el.getBoundingClientRect();
};
  const describe = function describe(el, styleNames, bounds) {
  const DEBUG_SOURCE = "_debugSource";
  const SECRET_NAME = /token|secret|password|passwd|api[-_]?key|auth|session|cookie|signature/i;
  const SECRET_VALUE = /^(?:[A-Za-z0-9+/_-]{32,}={0,2}|eyJ[\w-]+\.[\w-]+\.[\w-]+)$/;
  const clip = (text, max) => (text || "").replace(/\s+/g, " ").trim().slice(0, max);
  const tag = el.tagName.toLowerCase();
  const cssEscape = (value) => (window.CSS && CSS.escape ? CSS.escape(value) : value.replace(/[^\w-]/g, "\\$&"));
  // An id that is unique and doesn't look generated, else a path of tags (with a class or two) and nth-of-type.
  const selector = (() => {
    if (el.id && !/\d{3,}|:/.test(el.id) && document.querySelectorAll(`#${cssEscape(el.id)}`).length === 1) return `#${cssEscape(el.id)}`;
    const steps = [];
    for (let node = el; node && node.nodeType === 1 && node !== document.documentElement && steps.length < 6; node = node.parentElement) {
      let step = node.tagName.toLowerCase();
      if (node.id && !/\d{3,}|:/.test(node.id) && document.querySelectorAll(`#${cssEscape(node.id)}`).length === 1) {
        steps.unshift(`#${cssEscape(node.id)}`);
        break;
      }
      const classes = [...node.classList].filter((name) => /^[a-zA-Z][\w-]{1,30}$/.test(name) && !/\d{3,}|^css-|^sc-|^_/.test(name)).slice(0, 2);
      if (classes.length) step += classes.map((name) => `.${cssEscape(name)}`).join("");
      const parent = node.parentElement;
      if (parent) {
        const same = [...parent.children].filter((child) => child.tagName === node.tagName);
        if (same.length > 1) step += `:nth-of-type(${same.indexOf(node) + 1})`;
      }
      steps.unshift(step);
    }
    return steps.join(" > ") || "html";
  })();
  const implicitRole = {
    a: "link",
    button: "button",
    input: "textbox",
    select: "combobox",
    textarea: "textbox",
    img: "img",
    nav: "navigation",
    h1: "heading",
    h2: "heading",
    h3: "heading",
  };
  const role = el.getAttribute("role") || implicitRole[tag] || undefined;
  const name = clip(el.getAttribute("aria-label") || el.getAttribute("alt") || el.getAttribute("title") || el.innerText, 80) || undefined;
  // React development builds hang their fiber on the node: the components around it, and where the nearest was written.
  let components;
  let source;
  const fiberKey = Object.keys(el).find((key) => key.startsWith("__reactFiber$") || key.startsWith("__reactInternalInstance$"));
  if (fiberKey) {
    const names = [];
    for (let fiber = el[fiberKey]; fiber && names.length < 4; fiber = fiber.return) {
      const type = fiber.type;
      const component =
        typeof type === "function"
          ? type.displayName || type.name
          : type && typeof type === "object"
            ? type.displayName || type.render?.displayName || type.render?.name
            : null;
      if (component && /^[A-Z]/.test(component)) {
        names.unshift(component);
        // React's own field name (development builds before React 19).
        const debug = fiber[DEBUG_SOURCE];
        if (!source && debug?.fileName) {
          const file = String(debug.fileName).replace(/^.*?\/(?=(src|app|pages|components|lib)\/)/, "");
          source = `${file}:${debug.lineNumber}`;
        }
      }
    }
    if (names.length) components = names;
  }
  const label =
    el === document.documentElement
      ? "Page background"
      : `${components ? `<${components.at(-1)}> ` : ""}${tag}${name ? ` "${clip(name, 40).replace(/"/g, "'")}"` : ""}`;
  // The HTML with values that look like secrets taken out, and form values never included.
  const copy = el.cloneNode(true);
  for (const node of [copy, ...copy.querySelectorAll("*")]) {
    // oxlint-disable-next-line unicorn/no-useless-spread -- a copy: setAttribute below changes the live attribute list
    for (const attribute of [...node.attributes]) {
      if (attribute.name === "value" || SECRET_NAME.test(attribute.name) || SECRET_VALUE.test(attribute.value)) node.setAttribute(attribute.name, "[redacted]");
      else if (attribute.value.length > 200) node.setAttribute(attribute.name, `${attribute.value.slice(0, 200)}…`);
    }
    if (node.tagName === "SCRIPT" || node.tagName === "STYLE" || node.tagName === "SVG" || node.tagName === "svg") node.replaceChildren();
  }
  let html = copy.outerHTML.replace(/\s+/g, " ");
  if (html.length > 1500) html = `${html.slice(0, 1500)}…`;
  const computed = getComputedStyle(el);
  const styles = {};
  for (const style of styleNames) {
    const value = computed.getPropertyValue(style);
    if (value && value !== "normal" && value !== "none" && value !== "0px" && value !== "rgba(0, 0, 0, 0)") styles[style] = value;
  }
  const rect = bounds(el);
  return {
    selector,
    tag,
    label,
    ...(role ? { role } : {}),
    ...(name ? { name } : {}),
    ...(clip(el.innerText, 200) ? { text: clip(el.innerText, 200) } : {}),
    html,
    styles,
    box: { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) },
    viewport: { width: innerWidth, height: innerHeight },
    ...(components ? { components } : {}),
    ...(source ? { source } : {}),
  };
};
  // A picker already on the page ends quietly: it was replaced, not cancelled.
  window.__milagrePick?.replace?.();
  const host = document.createElement("milagre-pick");
  host.style.cssText = "position:fixed;inset:0;z-index:2147483647;display:block;";
  const root = host.attachShadow({ mode: "closed" });
  root.innerHTML = `<style>
    :host{all:initial}
    .catch{position:fixed;inset:0;cursor:crosshair}
    .box{position:fixed;pointer-events:none;border:2px solid __ACCENT__;border-radius:4px;background:__ACCENT__14;display:none}
    .label{position:fixed;pointer-events:none;display:none;max-width:420px;padding:3px 7px;border-radius:5px;background:#1c222b;color:#fff;font:500 11px/14px -apple-system,system-ui,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  </style><div class="catch"></div><div class="box"></div><div class="label"></div>`;
  const [catcher, box, label] = [root.querySelector(".catch"), root.querySelector(".box"), root.querySelector(".label")];
  let target = null;
  // What a person calls the element: its role and its text ("Button “Pay now”"), else its kind.
  const KINDS = { a: "Link", button: "Button", input: "Field", textarea: "Field", select: "Menu", img: "Image", h1: "Heading", h2: "Heading", h3: "Heading", h4: "Heading", p: "Text", li: "List item", ul: "List", ol: "List", nav: "Navigation", form: "Form", label: "Label", table: "Table", svg: "Icon", video: "Video" };
  const name = (el) => {
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute("role");
    const kind = role ? role[0].toUpperCase() + role.slice(1) : KINDS[tag] || (/^(div|section|article|main|header|footer|aside|span)$/.test(tag) ? "Box" : tag);
    const text = (el.getAttribute("aria-label") || el.getAttribute("alt") || el.getAttribute("placeholder") || el.innerText || "").replace(/\s+/g, " ").trim();
    return text ? kind + " “" + (text.length > 40 ? text.slice(0, 39) + "…" : text) + "”" : kind;
  };
  // Where the pointer last was: a comment pins there, as fractions of the picked element's box.
  let pointer = null;
  // The layer and the comment pins step aside while the page is asked what is under the pointer: Milagre's own
  // elements are never something to comment on.
  const under = (x, y) => {
    const pins = document.querySelector("milagre-pins");
    host.style.pointerEvents = "none";
    if (pins) pins.style.visibility = "hidden";
    let el = document.elementFromPoint(x, y);
    while (el?.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    host.style.pointerEvents = "";
    if (pins) pins.style.visibility = "";
    return el && !/^MILAGRE-/.test(el.tagName) ? (el === document.body ? document.documentElement : el) : document.documentElement;
  };
  const show = (el) => {
    target = el;
    if (!el) { box.style.display = label.style.display = "none"; return; }
    const r = bounds(el);
    Object.assign(box.style, { display: "block", left: r.left - 2 + "px", top: r.top - 2 + "px", width: r.width + 4 + "px", height: r.height + 4 + "px" });
    const fiberKey = Object.keys(el).find((key) => key.startsWith("__reactFiber$"));
    let component = "";
    for (let fiber = fiberKey && el[fiberKey]; fiber && !component; fiber = fiber.return) {
      const name = typeof fiber.type === "function" ? fiber.type.displayName || fiber.type.name : "";
      if (name && /^[A-Z]/.test(name)) component = name;
    }
    label.textContent = name(el) + (component ? "  ·  " + component : "");
    label.style.display = "block";
    const top = r.top - 24 >= 0 ? r.top - 24 : Math.min(innerHeight - 22, r.top + r.height + 6);
    Object.assign(label.style, { left: Math.max(4, Math.min(r.left - 2, innerWidth - 220)) + "px", top: top + "px" });
  };
  const finish = (value) => {
    removeEventListener("keydown", onKey, true);
    removeEventListener("pagehide", cancel, true);
    removeEventListener("scroll", onScroll, true);
    host.remove();
    if (window.__milagrePick === handle) delete window.__milagrePick;
    resolve(value);
  };
  const cancel = () => finish(null);
  const pick = () => {
    if (!target) return;
    let value = null;
    try {
      value = describe(target, ["display","position","width","height","margin","padding","gap","flex-direction","justify-content","align-items","color","background-color","font-size","font-weight","line-height","border-radius"], bounds);
      const r = bounds(target);
      const at = (p, start, size) => size > 0 ? Math.round(Math.min(1, Math.max(0, (p - start) / size)) * 1000) / 1000 : 0.5;
      value.point = pointer ? { x: at(pointer.x, r.left, r.width), y: at(pointer.y, r.top, r.height) } : { x: 0.5, y: 0.5 };
    } catch (error) { value = null; }
    finish(value);
  };
  const onKey = (event) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); cancel(); }
    else if (event.key === "Enter" && target) { event.preventDefault(); event.stopImmediatePropagation(); pick(); }
  };
  const onScroll = () => target && show(target);
  catcher.addEventListener("pointermove", (event) => { pointer = { x: event.clientX, y: event.clientY }; show(under(event.clientX, event.clientY)); });
  catcher.addEventListener("pointerdown", (event) => { event.preventDefault(); event.stopPropagation(); pointer = { x: event.clientX, y: event.clientY }; show(under(event.clientX, event.clientY)); });
  catcher.addEventListener("click", (event) => { event.preventDefault(); event.stopPropagation(); pick(); });
  // A wheel scrolls the page under the layer.
  catcher.addEventListener("wheel", () => { host.style.pointerEvents = "none"; requestAnimationFrame(() => { host.style.pointerEvents = ""; }); }, { passive: true });
  addEventListener("keydown", onKey, true);
  addEventListener("pagehide", cancel, true);
  addEventListener("scroll", onScroll, true);
  const handle = { cancel, replace: () => finish(undefined) };
  window.__milagrePick = handle;
  (document.body || document.documentElement).append(host);
}))()