// @ts-check
const { FILL } = require("@milagre/core/browser-login-fill");

/** CDP methods that type into a page or change it: after one, a password on that page may not be the person's. */
const PAGE_WRITES =
  /^(Input\.|Runtime\.(evaluate|callFunctionOn|compileScript|runScript)$|DOM\.(set\w+|remove\w+|moveTo|copyTo|undo|redo)$|CSS\.(set\w+|add\w+|createStyleSheet)$|Debugger\.(set\w+|evaluateOnCallFrame|restartFrame)$|Page\.setDocumentContent$|Fetch\.fulfillRequest$|Network\.continueInterceptedRequest$)/;
/** CDP methods that run code in every later document of the page too: the page stays marked until it closes. */
const STANDING_WRITES = /^(Page\.addScriptToEvaluateOn\w+|Runtime\.addBinding)$/;
/**
 * What an agent can't do while a password is in a field of the page: run code there (now or on a later document),
 * debug it, dump its memory, or read the DOM, which can hold the password in a `value` attribute (React keeps it there).
 */
const TYPED_REFUSED =
  /^(Runtime\.(?!(enable|disable|runIfWaitingForDebugger|releaseObject|releaseObjectGroup|discardConsoleEntries)$)|Debugger\.(?!(disable|resume)$)|DOMDebugger\.|HeapProfiler\.|DOM\.(?!(enable|disable|getBoxModel|getContentQuads|scrollIntoViewIfNeeded|focus|setFileInputFiles|resolveNode)$)|CSS\.(set\w+|add\w+|createStyleSheet)$|Page\.(addScriptToEvaluateOn\w+|setDocumentContent|captureSnapshot)$|Tracing\.start$|Fetch\.(fulfillRequest|continueResponse|getResponseBody|takeResponseBodyAsStream)$|Network\.(continueInterceptedRequest|setRequestInterception|getResponseBodyForInterception|takeResponseBodyForInterceptionAsStream)$)/;
/** What shows the page as it looks: refused while a password on it shows as text. */
const VISUAL =
  /^(Page\.(captureScreenshot|startScreencast|printToPDF)$|Accessibility\.|LayerTree\.(makeSnapshot|loadSnapshot|replaySnapshot|snapshotCommandLog|profileSnapshot)$|Tracing\.start$)/;
/** DOM snapshots carry every field's current value, a password's too. */
const SNAPSHOTS = /^DOMSnapshot\./;

const TYPED =
  "A password you typed, or one Milagre filled, is on this page, so agents can't run scripts on it or read its fields until it loads another page. Use browser_snapshot, or navigate first.";
const TRACED = "That recording ran while a password was on the page, so its data isn't shown.";
const SNAPSHOT = "DOM snapshots include what's typed in password fields, so the Browser panel doesn't take them. Use browser_snapshot.";
const POSTED = "That request was sent while a password was on the page, so its body isn't shown.";
const SHOWN =
  "A password shows as text on this page, so agents get no screenshot or accessibility tree of it until it's hidden again or the page loads another one.";
const MAX_REDACTED = 5000;
/** Requests sent this long before a password was first typed are treated as sent with it: the two reports can cross. */
const RECENT_MS = 1000;
const RECENT_MAX = 200;
const GRAY_FRAME =
  "/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAACKADAAQAAAABAAAACAAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgACAAIAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMAAgICAgICAwICAwUDAwMFBgUFBQUGCAYGBgYGCAoICAgICAgKCgoKCgoKCgwMDAwMDA4ODg4ODw8PDw8PDw8PD//bAEMBAgICBAQEBwQEBxALCQsQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEP/dAAQAAf/aAAwDAQACEQMRAD8AKKKKAP/Z";

const scriptUrl = (params) => {
  try {
    return new URL(String(/** @type {any} */ (params)?.url ?? "")).protocol === "javascript:";
  } catch {
    return false;
  }
};
const filling = (method, params) => method === "Runtime.callFunctionOn" && /** @type {any} */ (params)?.functionDeclaration === FILL;
const altered = (method, params) =>
  method === "Fetch.continueRequest" && Object.keys(/** @type {any} */ (params) ?? {}).some((key) => key !== "requestId" && key !== "interceptResponse");

/**
 * What a CDP command does to a page, before it's sent: `refused` is the message an agent gets instead, `write` that it
 * changes the page, `code` that it can leave code running there, `standing` that it runs on later documents too,
 * `fill` that it's Milagre's own saved-login fill, `visual` that it shows the page as it looks while a password is on it.
 * @param {string} method @param {unknown} params
 * @param {{ typed: boolean; redacted: Set<string>; bodiesClosed: boolean; closedStreams: Set<string> }} page
 */
function classify(method, params, page) {
  if (SNAPSHOTS.test(method)) return { refused: SNAPSHOT };
  if (method === "Network.getRequestPostData" && (page.typed || page.bodiesClosed || page.redacted.has(String(/** @type {any} */ (params)?.requestId))))
    return { refused: POSTED };
  if (filling(method, params)) return { write: true, fill: /** @type {any} */ (params)?.arguments?.[1]?.value === "password" ? "password" : "username" };
  if (
    (method === "IO.read" || method === "IO.resolveBlob") &&
    page.closedStreams.has(String(/** @type {any} */ (params)?.handle ?? /** @type {any} */ (params)?.objectId))
  )
    return { refused: TRACED };
  const standing = STANDING_WRITES.test(method);
  const runs = scriptUrl(params) && method === "Page.navigate";
  if (page.typed && (TYPED_REFUSED.test(method) || runs || altered(method, params))) return { refused: TYPED };
  if (page.typed && VISUAL.test(method)) return { visual: true };
  const write = standing || runs || altered(method, params) || PAGE_WRITES.test(method);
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
 * password there on every keystroke), and while a password is on the page neither do DOM changes or a request's body,
 * nor a screencast frame while it shows as text (a gray frame takes its place, so the viewer still acknowledges it).
 * @param {string} method @param {any} params
 * A recording that was running when a password came onto the page sends nothing until it ends, and its stream stays closed.
 * @param {{ typed: boolean; exposed: boolean; redacted: Set<string>; bodiesClosed: boolean; recent: [string, number][]; recentFullAt: number; traceTainted: boolean; tracing: boolean; closedStreams: Set<string> }} page
 */
function screen(method, params, page) {
  if (method === "Tracing.dataCollected" && page.traceTainted) return null;
  if (method === "Tracing.tracingComplete") {
    if (page.traceTainted && params?.stream) page.closedStreams.add(String(params.stream));
    page.tracing = false;
    page.traceTainted = false;
  }
  if (method === "DOM.attributeModified" && params?.name === "value") return null;
  if (method === "Network.requestWillBeSent" && params?.requestId) {
    const now = Date.now();
    page.recent.push([String(params.requestId), now]);
    while (now - (page.recent[0]?.[1] ?? now) > RECENT_MS) page.recent.shift();
    if (page.recent.length > RECENT_MAX) {
      page.recentFullAt = now;
      page.recent.length = 0;
    }
  }
  if (!page.typed) return params;
  if (method.startsWith("Accessibility.") && page.exposed) return null;
  if (method.startsWith("DOM.") && method !== "DOM.documentUpdated") return null;
  if (method === "Page.screencastFrame" && page.exposed) return grayFrame(params);
  if (method === "Network.requestWillBeSent" || method === "Network.requestIntercepted" || method === "Fetch.requestPaused") {
    for (const id of [params?.requestId, params?.networkId, params?.interceptionId]) if (id) page.redacted.add(String(id));
    if (page.redacted.size > MAX_REDACTED) {
      page.bodiesClosed = true;
      page.redacted.clear();
    }
    return { ...params, request: withoutBody(params?.request) };
  }
  return params;
}

/**
 * Moves the requests sent just before a password was first typed into the hidden set.
 * Past RECENT_MAX in that second, every body of the page stays hidden instead.
 * @param {{ redacted: Set<string>; recent: [string, number][]; recentFullAt: number; bodiesClosed: boolean }} page @param {number} [now]
 */
function hideRecent(page, now = Date.now()) {
  if (now - page.recentFullAt <= RECENT_MS) page.bodiesClosed = true;
  for (const [id, at] of page.recent) if (now - at <= RECENT_MS) page.redacted.add(id);
}

/** A screencast frame with its picture replaced, so the viewer still acknowledges it. @param {any} params */
const grayFrame = (params) => ({ ...params, data: GRAY_FRAME });

module.exports = { classify, screen, hideRecent, grayFrame, VISUAL, POSTED, SHOWN };
