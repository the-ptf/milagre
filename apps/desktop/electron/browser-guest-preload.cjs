// @ts-check
// Runs in the isolated world of every frame of each Browser panel page, never in the page's own world, so the page can't
// reach this script or its channel. It tells Milagre's main process:
// - that a password field took input (typed by the person, or set by Milagre's saved-login fill), so agents' reads stop;
// - whether that password shows as text anywhere in the frame (a "Show password" button), so screenshots stop too;
// - in the top frame, the site, username and password of a sign-in the person submits, so Milagre can offer to save it.
// A sign-in form that would send a password by GET, in the address, is sent by POST instead. A mouse's back and forward
// buttons (3 and 4) go back and forward in the page's history, as in Chrome, unless the page takes the press.
const { ipcRenderer } = require("electron");

const USERNAME_TYPES = new Set(["text", "email", "tel", ""]);
let last = "";
const getter = (proto, name, target) => /** @type {any} */ (Object.getOwnPropertyDescriptor(proto, name)).get.call(target);
/** A form's own controls, wherever they sit (`form="…"` included), read through the browser's getter. @param {HTMLFormElement} form @returns {Element[]} */
const controlsOf = (form) => [...getter(HTMLFormElement.prototype, "elements", form)];
/** The form a control belongs to, by the browser's own reckoning. @param {Element} element @returns {HTMLFormElement | null} */
const formOf = (element) =>
  element instanceof HTMLButtonElement || element instanceof HTMLInputElement
    ? getter(element instanceof HTMLButtonElement ? HTMLButtonElement.prototype : HTMLInputElement.prototype, "form", element)
    : element.closest("form");
/** A control that submits its form natively, whatever its markup says. @param {Element} element */
const submits = (element) =>
  (element instanceof HTMLButtonElement && getter(HTMLButtonElement.prototype, "type", element) === "submit") ||
  (element instanceof HTMLInputElement && ["submit", "image"].includes(getter(HTMLInputElement.prototype, "type", element)));
/** A form whose sign-in is offered from its submit event, which a click or Enter on it fires. @param {HTMLFormElement | null} form */
const submitsNatively = (form) => Boolean(form && controlsOf(form).some(submits));

/** @param {Element | null} element */
const filledPassword = (element) => element instanceof HTMLInputElement && element.type === "password" && element.value.length > 0;

/** @param {ParentNode} scope @returns {Element[]} */
const inputsIn = (scope) => (scope instanceof HTMLFormElement ? controlsOf(scope) : [...scope.querySelectorAll("input")]);

/** @param {ParentNode} scope */
function passwordIn(scope) {
  const found = inputsIn(scope).filter(holdsPassword);
  return found.length === 1 ? /** @type {HTMLInputElement} */ (found[0]) : null;
}

/** @param {HTMLInputElement} password */
function usernameFor(password) {
  const inputs = inputsIn(formOf(password) ?? document);
  const named = inputs.find((input) => input instanceof HTMLInputElement && (input.getAttribute("autocomplete") ?? "").split(/\s+/).includes("username"));
  if (named instanceof HTMLInputElement && named.value) return named.value;
  const before = inputs.filter(
    (input) =>
      input instanceof HTMLInputElement &&
      USERNAME_TYPES.has(input.type) &&
      input.value &&
      input.compareDocumentPosition(password) & Node.DOCUMENT_POSITION_FOLLOWING,
  );
  return before.length ? /** @type {HTMLInputElement} */ (before.at(-1)).value : "";
}

/** @param {Event} event @param {ParentNode | null} scope */
function offer(event, scope) {
  if (!event.isTrusted || window !== window.top) return;
  const password = scope ? passwordIn(scope) : null;
  if (!password) return;
  const login = { origin: location.origin, username: usernameFor(password).slice(0, 500), password: password.value };
  const key = `${login.origin}\n${login.username}\n${login.password}`;
  if (key === last) return;
  last = key;
  ipcRenderer.send("browser-panel:login-candidate", login);
}

/** Every field that held a password in this document with what it holds now, even after a Show button made it text. */
const fields = new Map();
/** The values those fields held when the person finished editing them, since the page may have copied one. */
const kept = new Set();
const KEPT_MAX = 20;
let overflow = false;
let shownNow = false;
let heartbeat = 0;
const sent = { trusted: false, filled: false };
/** @type {Set<Document | ShadowRoot>} */
const watched = new Set();
/** @param {Element} element */
const holdsPassword = (element) => filledPassword(element) || (element instanceof HTMLInputElement && fields.has(element) && element.value.length > 0);
/** Fields that were password fields until a Show button made them text, perhaps before anything was typed. */
const wasPassword = new WeakSet();
const typeWatch = new MutationObserver((records) => {
  for (const record of records) if ((record.oldValue ?? "").toLowerCase() === "password") wasPassword.add(record.target);
});
/** @param {Document | ShadowRoot} root */
const watchTypes = (root) => typeWatch.observe(root, { subtree: true, attributes: true, attributeFilter: ["type"], attributeOldValue: true });
watchTypes(document);

/** @param {Document | ShadowRoot} root @param {(Document | ShadowRoot)[]} out */
function openRoots(root, out = []) {
  out.push(root);
  for (const element of root.querySelectorAll("*")) if (element.shadowRoot) openRoots(element.shadowRoot, out);
  return out;
}

function shown() {
  if (overflow) return true;
  const values = new Set([...fields.values(), ...kept].filter(Boolean));
  if (!values.size) return false;
  for (const root of openRoots(document)) {
    watch(root);
    for (const input of root.querySelectorAll("input, textarea")) {
      const plain = input instanceof HTMLTextAreaElement || (input instanceof HTMLInputElement && input.type !== "password");
      if (plain && values.has(/** @type {HTMLInputElement} */ (input).value)) return true;
    }
    const text = root instanceof Document ? root.documentElement?.textContent : root.textContent;
    for (const value of values) if (value.length >= 4 && text?.includes(value)) return true;
  }
  return false;
}

function update() {
  if (!fields.size) return;
  shownNow = shown();
  ipcRenderer.send("browser-panel:password-shown", { shown: shownNow });
}

const observer = new MutationObserver(update);

/** @param {Document | ShadowRoot} root */
function watch(root) {
  if (watched.has(root)) return;
  watched.add(root);
  observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["type"] });
  if (root instanceof ShadowRoot) {
    watchTypes(root);
    root.addEventListener("input", onInput, true);
    root.addEventListener("change", onChange, true);
    root.addEventListener("submit", onSubmit, true);
  }
}

/** @param {string} value */
function keep(value) {
  if (!value) return;
  kept.add(value);
  if (kept.size > KEPT_MAX) overflow = true;
}

/** @param {Event} event */
function onChange(event) {
  const target = event.composedPath()[0];
  if (target instanceof HTMLInputElement && fields.has(target)) keep(target.value);
}

/** @param {Event} event */
function onInput(event) {
  const target = event.composedPath()[0];
  if (!(target instanceof HTMLInputElement)) return;
  if (!fields.has(target) && !((target.type === "password" || wasPassword.has(target)) && target.value)) return;
  fields.set(target, target.value);
  watch(document);
  const root = target.getRootNode();
  if (root instanceof ShadowRoot) watch(root);
  heartbeat ||= window.setInterval(update, 500);
  const kind = event.isTrusted ? "trusted" : "filled";
  if (!sent[kind]) {
    sent[kind] = true;
    ipcRenderer.send("browser-panel:password-typed", { trusted: event.isTrusted });
  }
  update();
}

/** @param {Event} event */
function onSubmit(event) {
  const form = event.composedPath()[0];
  if (!(form instanceof HTMLFormElement)) return;
  const controls = controlsOf(form);
  if (controls.some(holdsPassword)) {
    for (const control of controls) if (control instanceof HTMLInputElement && fields.has(control)) keep(control.value);
    if (getter(HTMLFormElement.prototype, "method", form) === "get") Element.prototype.setAttribute.call(form, "method", "post");
    const submitter = /** @type {SubmitEvent} */ (event).submitter;
    const proto =
      submitter instanceof HTMLButtonElement ? HTMLButtonElement.prototype : submitter instanceof HTMLInputElement ? HTMLInputElement.prototype : null;
    if (proto && Element.prototype.hasAttribute.call(submitter, "formmethod") && getter(proto, "formMethod", submitter) === "get")
      Element.prototype.setAttribute.call(submitter, "formmethod", "post");
  }
  offer(event, form);
}

ipcRenderer.on("browser-panel:password-shown?", (_event, nonce) => ipcRenderer.send("browser-panel:password-shown", { nonce, shown: shown() || shownNow }));
document.addEventListener("input", onInput, true);
document.addEventListener("change", onChange, true);
document.addEventListener("submit", onSubmit, true);
document.addEventListener(
  "click",
  (event) => {
    const target = event.target instanceof Element ? event.target.closest("button, input[type=submit], input[type=image], [role=button]") : null;
    if (!target) return;
    const form = formOf(target);
    if (submitsNatively(form)) return;
    offer(event, form ?? document);
  },
  true,
);
document.addEventListener(
  "keydown",
  (event) => {
    if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement)) return;
    const form = formOf(event.target);
    if (!submitsNatively(form)) offer(event, form ?? document);
  },
  true,
);

addEventListener(
  "mouseup",
  (event) => {
    const step = event.button === 3 ? -1 : event.button === 4 ? 1 : 0;
    if (step) setTimeout(() => event.defaultPrevented || history.go(step));
  },
  true,
);
