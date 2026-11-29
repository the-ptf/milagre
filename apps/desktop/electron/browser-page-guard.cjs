// @ts-check
const { FILL } = require("@milagre/core/browser-login-fill");

/** CDP methods that type into a page or change it: after one, a password on that page may not be the person's. */
const PAGE_WRITES =
  /^(Input\.|Runtime\.(evaluate|callFunctionOn|compileScript|runScript)$|DOM\.(set\w+|remove\w+|moveTo|copyTo|undo|redo)$|CSS\.(set\w+|add\w+|createStyleSheet)$|Debugger\.(set\w+|evaluateOnCallFrame|restartFrame)$|Page\.setDocumentContent$)/;
/** CDP methods that run code in every later document of the page too: the page stays marked until it closes. */
const STANDING_WRITES = /^(Page\.addScriptToEvaluateOn\w+|Runtime\.addBinding)$/;
/**
 * What an agent can't do while a password is in a field of the page: run code there (now or on a later document),
 * debug it, dump its memory, or read the DOM, which can hold the password in a `value` attribute (React keeps it there).
 */
const TYPED_REFUSED =
  /^(Runtime\.(?!(enable|disable|runIfWaitingForDebugger|releaseObject|releaseObjectGroup|discardConsoleEntries)$)|Debugger\.(?!(disable|resume)$)|DOMDebugger\.|HeapProfiler\.|DOM\.(?!(enable|disable|getBoxModel|getContentQuads|scrollIntoViewIfNeeded|focus|setFileInputFiles)$)|CSS\.(set\w+|add\w+|createStyleSheet)$|Page\.(addScriptToEvaluateOn\w+|setDocumentContent)$)/;
/** DOM snapshots carry every field's current value, a password's too. */
const SNAPSHOTS = /^DOMSnapshot\./;

const TYPED =
  "A password you typed, or one Milagre filled, is on this page, so agents can't run scripts on it or read its fields until it loads another page. Use browser_snapshot, or navigate first.";
const SNAPSHOT = "DOM snapshots include what's typed in password fields, so the Browser panel doesn't take them. Use browser_snapshot.";
const POSTED = "That request was sent while a password was on the page, so its body isn't shown.";

const scriptUrl = (params) => /^\s*javascript:/i.test(String(/** @type {any} */ (params)?.url ?? ""));
const filling = (method, params) => method === "Runtime.callFunctionOn" && /** @type {any} */ (params)?.functionDeclaration === FILL;

/**
 * What a CDP command does to a page, before it's sent: `refused` is the message an agent gets instead, `write` that it
 * changes the page, `code` that it can leave code running there, `standing` that it runs on later documents too,
 * `fill` that it's Milagre's own saved-login fill.
 * @param {string} method @param {unknown} params
 * @param {{ typed: boolean; redacted: Set<string> }} page
 */
function classify(method, params, page) {
  if (SNAPSHOTS.test(method)) return { refused: SNAPSHOT };
  if (method === "Network.getRequestPostData" && page.redacted.has(String(/** @type {any} */ (params)?.requestId))) return { refused: POSTED };
  if (filling(method, params)) return { write: true, fill: true };
  const standing = STANDING_WRITES.test(method);
  const runs = scriptUrl(params) && method === "Page.navigate";
  if (page.typed && (TYPED_REFUSED.test(method) || runs)) return { refused: TYPED };
  const write = standing || runs || PAGE_WRITES.test(method);
  return { write, code: write && !method.startsWith("Input."), standing };
}

/** @param {any} request */
const withoutBody = (request) => {
  if (!request || typeof request !== "object") return request;
  const { postData: _postData, postDataEntries: _entries, ...rest } = request;
  return { ...rest, hasPostData: false };
};

/**
 * A CDP event for an agent, or null when it can't see it: a `value` attribute change never goes out (a page may mirror a
 * password there on every keystroke), and while a password is on the page neither do DOM changes or a request's body.
 * @param {string} method @param {any} params
 * @param {{ typed: boolean; redacted: Set<string> }} page
 */
function screen(method, params, page) {
  if (method === "DOM.attributeModified" && params?.name === "value") return null;
  if (!page.typed) return params;
  if (method.startsWith("DOM.") && method !== "DOM.documentUpdated") return null;
  if (method === "Network.requestWillBeSent" || method === "Network.requestIntercepted" || method === "Fetch.requestPaused") {
    for (const id of [params?.requestId, params?.networkId, params?.interceptionId]) if (id) page.redacted.add(String(id));
    while (page.redacted.size > 500) page.redacted.delete(/** @type {string} */ (page.redacted.values().next().value));
    return { ...params, request: withoutBody(params?.request) };
  }
  return params;
}

module.exports = { classify, screen, PAGE_WRITES, STANDING_WRITES, TYPED_REFUSED, TYPED, SNAPSHOT, POSTED };
