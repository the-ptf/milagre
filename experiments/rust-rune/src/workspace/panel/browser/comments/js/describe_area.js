(() => {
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
  const left = __X__ * innerWidth, top = __Y__ * innerHeight;
  const right = Math.min(innerWidth, left + __W__ * innerWidth), bottom = Math.min(innerHeight, top + __H__ * innerHeight);
  const layers = [...document.querySelectorAll("milagre-pins, milagre-pick")];
  for (const layer of layers) layer.style.visibility = "hidden";
  let el = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
  for (const layer of layers) layer.style.visibility = "";
  const holds = (node) => { const r = bounds(node); return r.left <= left + 1 && r.top <= top + 1 && r.left + r.width >= right - 1 && r.top + r.height >= bottom - 1; };
  while (el && el !== document.documentElement && !holds(el)) el = el.parentElement;
  if (!el || el === document.body || /^MILAGRE-/.test(el.tagName)) el = document.documentElement;
  const value = describe(el, ["display","position","width","height","margin","padding","gap","flex-direction","justify-content","align-items","color","background-color","font-size","font-weight","line-height","border-radius"], bounds);
  const r = bounds(el);
  const at = (p, start, size) => size > 0 ? Math.round(Math.min(1, Math.max(0, (p - start) / size)) * 1000) / 1000 : 0;
  value.point = { x: at(left, r.left, r.width), y: at(top, r.top, r.height) };
  value.area = { x: Math.round(left), y: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top) };
  return value;
})()