// @ts-check
// Runs in the isolated world of every frame of each Browser panel page, never in the page's own world, so the page can't
// reach this script or its channel. It tells Milagre's main process:
// - that a password field took input (typed by the person, or set by Milagre's saved-login fill), so agents' reads stop;
// - whether that password shows as text anywhere in the frame (a "Show password" button), so screenshots stop too;
// - in the top frame, the site, username and password of a sign-in the person submits, so Milagre can offer to save it.
// A sign-in form that would send a password by GET, in the address, is sent by POST instead.
const { ipcRenderer } = require("electron");

const USERNAME_TYPES = new Set(["text", "email", "tel", ""]);
let last = "";

/** @param {Element | null} element */
const filledPassword = (element) => element instanceof HTMLInputElement && element.type === "password" && element.value.length > 0;

/** @param {ParentNode} root */
function passwordIn(root) {
  const fields = [...root.querySelectorAll("input[type=password]")].filter(filledPassword);
  return fields.length === 1 ? /** @type {HTMLInputElement} */ (fields[0]) : null;
}

/** @param {HTMLInputElement} password */
function usernameFor(password) {
  const root = password.form ?? document;
  const named = root.querySelector("input[autocomplete~=username]");
  if (named instanceof HTMLInputElement && named.value) return named.value;
  const before = [...root.querySelectorAll("input")].filter(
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

let field = /** @type {HTMLInputElement | null} */ (null);
let value = "";
let shownNow = false;
const sent = { trusted: false, filled: false };
/** @type {Set<Document | ShadowRoot>} */
const roots = new Set();

function shown() {
  if (!field || !value) return false;
  for (const root of roots) {
    for (const input of root.querySelectorAll("input, textarea"))
      if (input instanceof HTMLInputElement ? input.type !== "password" && input.value === value : /** @type {HTMLTextAreaElement} */ (input).value === value)
        return true;
    const text = root instanceof Document ? root.documentElement?.textContent : root.textContent;
    if (value.length >= 4 && text?.includes(value)) return true;
  }
  return false;
}

function update() {
  const now = shown();
  if (now === shownNow) return;
  shownNow = now;
  ipcRenderer.send("browser-panel:password-shown", { shown: now });
}

const observer = new MutationObserver(update);

/** @param {Document | ShadowRoot} root */
function watch(root) {
  if (roots.has(root)) return;
  roots.add(root);
  observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["type"] });
  if (root instanceof ShadowRoot) {
    root.addEventListener("input", onInput, true);
    root.addEventListener("submit", onSubmit, true);
  }
}

/** @param {Event} event */
function onInput(event) {
  const target = event.composedPath()[0];
  if (target instanceof HTMLInputElement && target === field) value = target.value;
  else if (target instanceof HTMLInputElement && target.type === "password" && target.value) {
    field = target;
    value = target.value;
    watch(document);
    const root = target.getRootNode();
    if (root instanceof ShadowRoot) watch(root);
  }
  if (field && target === field && !sent[event.isTrusted ? "trusted" : "filled"]) {
    sent[event.isTrusted ? "trusted" : "filled"] = true;
    ipcRenderer.send("browser-panel:password-typed", { trusted: event.isTrusted });
  }
  if (field) update();
}

/** @param {Event} event */
function onSubmit(event) {
  const form = event.composedPath()[0];
  if (!(form instanceof HTMLFormElement)) return;
  if ([...form.elements].some(filledPassword)) {
    if (form.method === "get") form.setAttribute("method", "post");
    const submitter = /** @type {SubmitEvent} */ (event).submitter;
    if (
      (submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement) &&
      submitter.hasAttribute("formmethod") &&
      submitter.formMethod === "get"
    )
      submitter.setAttribute("formmethod", "post");
  }
  offer(event, form);
}

ipcRenderer.on("browser-panel:password-shown?", (_event, nonce) => ipcRenderer.send("browser-panel:password-shown", { nonce, shown: shown() }));
document.addEventListener("input", onInput, true);
document.addEventListener("submit", onSubmit, true);
document.addEventListener(
  "click",
  (event) => {
    const target = event.target instanceof Element ? event.target.closest("button, input[type=submit], input[type=image], [role=button]") : null;
    if (target) offer(event, target.closest("form") ?? document);
  },
  true,
);
document.addEventListener(
  "keydown",
  (event) => {
    if (event.key === "Enter" && event.target instanceof HTMLInputElement) offer(event, event.target.form ?? document);
  },
  true,
);
