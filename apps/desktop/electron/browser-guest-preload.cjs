// @ts-check
// Runs in each Browser panel page's isolated world, never in the page's own: when the person submits a sign-in there
// with their own click or Enter, it tells Milagre's main process the site, the username and the password, so Milagre can
// offer to save the login. The page can't reach this script or its channel.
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

let typed = false;
document.addEventListener(
  "input",
  (event) => {
    if (typed || !event.isTrusted || !(event.target instanceof HTMLInputElement) || event.target.type !== "password") return;
    typed = true;
    ipcRenderer.send("browser-panel:password-typed");
  },
  true,
);
document.addEventListener("submit", (event) => offer(event, event.target instanceof HTMLFormElement ? event.target : null), true);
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
