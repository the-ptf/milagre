import assert from "node:assert/strict";
import { test } from "node:test";
import {
  artifactDownload,
  artifactTab,
  libraryCardLine,
  libraryRecent,
  libraryRecentLine,
  libraryEditLabel,
  onArtifactTab,
  ARTIFACT_CSP,
  ARTIFACT_PAGE,
  ARTIFACT_PAGE_SCRIPT,
  ARTIFACT_SHELL_SCRIPT,
  DESIGNS_CANVAS_SCRIPT,
  DESIGN_CODE_CSP,
  RESOLVED_STEP,
  artifactDocument,
  artifactShell,
  hasDiagrams,
  nearText,
  readPageMessage,
  sentNumbers,
  chosenDesign,
  designActivity,
  designsCanvasShell,
  designGroups,
  designFeedbackMessage,
  designFeedbackText,
  newCommentId,
  parseDesignFeedback,
  commentReplyMessage,
  parseCommentReply,
  REPLIED_STEP,
  resolutionNotes,
  sharePublicNotice,
  shareScopeLabel,
  shareSheetTitle,
  shareStateLabel,
  shareStatusLine,
  shareTone,
  type DesignLibraryEntry,
  type DesignPageShare,
} from "./artifact.ts";
import { DESIGN_FRAME_ROUTER } from "./artifact-document.mjs";
import { replyActivity } from "./reply-parts.ts";

const policy = `<meta http-equiv="Content-Security-Policy" content="${ARTIFACT_CSP}">`;
const escape = /<script>[^<]*milagre:artifact-escape[^<]*<\/script>/.exec(artifactDocument(""))![0];

test("the policy comes first, after the doctype, ahead of anything the design wrote", () => {
  assert.equal(
    artifactDocument('<!-- hi --><!doctype html><html><head lang="en"><title>x</title></head></html>'),
    `<!-- hi --><!doctype html>${policy}${escape}<html><head lang="en"><title>x</title></head></html>`,
  );
  assert.equal(artifactDocument("<html><body>hi</body></html>"), `<!doctype html>${policy}${escape}<html><body>hi</body></html>`);
  assert.match(
    artifactDocument("<div>hi</div>"),
    /^<!doctype html><meta http-equiv="Content-Security-Policy"[^>]+><meta charset="utf-8"><meta name="viewport"[^>]+><script>.*<\/script><div>hi<\/div>$/,
  );
});

test("a decoy <head> in a comment or a script string can't take the policy", () => {
  for (const html of ["<html><!-- <head> --><head></head><body></body></html>", '<html><script>var s="<head>"</script><head></head></html>']) {
    const document = artifactDocument(html);
    assert.ok(document.startsWith(`<!doctype html>${policy}${escape}<html>`), document);
  }
});

test("the policy blocks requests the design makes itself", () => {
  assert.match(ARTIFACT_CSP, /default-src 'none'/);
  assert.doesNotMatch(ARTIFACT_CSP, /connect-src/);
  assert.equal(
    ARTIFACT_CSP.split("; ").find((directive) => directive.startsWith("script-src")),
    "script-src 'unsafe-inline'",
  );
});

test("feedback remains human-readable without preview cards or agent instructions", () => {
  const design = { id: "login", title: "Login", version: 2 };
  assert.equal(
    designFeedbackText({
      choice: design,
      comments: [{ design, id: "12345678", nodeId: "button", x: 0.5, y: 0.5, text: "Make this bigger.\nKeep the color." }],
    }),
    "Chose Login (version 2).\n\nLogin (version 2): Make this bigger.\nKeep the color.",
  );
  assert.equal(designFeedbackText({ comments: [] }), "");
});

test("a finished design leaves the activity to show as a card; one still running or failed stays a row", () => {
  const done = {
    id: "a",
    kind: "artifact" as const,
    title: "Showed `Login`",
    status: "done" as const,
    offset: 0,
    artifact: { id: "x1", version: 1, title: "Login" },
  };
  const running = { id: "b", kind: "artifact" as const, title: "Showed `Card`", status: "running" as const, offset: 0 };
  const reply = replyActivity("Here it is.", [done, running]);
  assert.deepEqual(reply.artifacts, [done]);
  assert.deepEqual(reply.activity, [{ type: "step", step: running }]);
});

test("feedback names each design and where on it a comment was pinned", () => {
  const login = { id: "login", version: 2, title: "Login" };
  assert.equal(
    designFeedbackMessage({
      comments: [
        { design: login, x: 0.42, y: 0.181, text: " Bigger button " },
        { design: { id: "home", version: 1, title: "Home" }, text: "Too busy" },
      ],
    }),
    'Comments on the designs:\n\n1. On the design "Login" (login, version 2), 42% across and 18% down: Bigger button\n2. On the design "Home" (home, version 1): Too busy\n\nRead the latest design with design_read, then revise its layers with design_apply and expectedVersion. Keep its id.',
  );
});

test("editable feedback keeps the selected layer and asks for a version-safe edit", () => {
  const comment = { design: { id: "welcome", version: 2, title: "Welcome" }, x: 0.5, y: 0.25, nodeId: "heading", id: "1234abcd", text: "Use a larger title" };
  const message = designFeedbackMessage({ comments: [comment] });
  assert.match(message, /layer "heading"/);
  assert.match(message, /design_apply and expectedVersion/);
  assert.doesNotMatch(message, /artifact_read|artifact_show/);
  assert.deepEqual(parseDesignFeedback(message), { choice: null, comments: [comment] });
});

test("a comment's attached images ride as image mentions and read back", () => {
  const login = { id: "login", version: 2, title: "Login" };
  const page = { id: "report", version: 1, title: "Report", format: "html" as const };
  const comments = [
    { design: login, x: 0.5, y: 0.25, id: "1234abcd", text: "Match this", images: [1, 2] },
    { design: page, x: 0.1, y: 0.2, id: "5678abcd", text: "", images: [3] },
  ];
  const message = designFeedbackMessage({ comments });
  assert.match(message, /: Match this \[Image #1\] \[Image #2\]\n/);
  assert.match(message, /down: \[Image #3\]\n/);
  assert.deepEqual(parseDesignFeedback(message), { choice: null, comments });
});

test("feedback without a pinned layer still requests a version-safe structured edit", () => {
  const comment = { design: { id: "welcome", version: 2, title: "Welcome" }, text: "Use a larger title" };
  const message = designFeedbackMessage({ comments: [comment] });
  assert.match(message, /design_read/);
  assert.match(message, /design_apply and expectedVersion/);
  assert.doesNotMatch(message, /artifact_read|artifact_show/);
  assert.deepEqual(parseDesignFeedback(message), { choice: null, comments: [comment] });
});

test("retired feedback instructions still parse as historical comments", () => {
  const body = 'A comment on the designs:\n\n1. On the design "Home" (home, version 1): Bigger title\n\nRevise them with artifact_show and keep their ids.';
  assert.deepEqual(parseDesignFeedback(body), { choice: null, comments: [{ design: { id: "home", title: "Home", version: 1 }, text: "Bigger title" }] });
});

test("a choice leads the feedback, and reads back as the chosen design", () => {
  const choice = { id: "home-b", version: 3, title: "Home, variant B" };
  const alone = designFeedbackMessage({ choice, comments: [] });
  assert.equal(alone, 'I chose the design "Home, variant B" (home-b, version 3). Continue from this one.');
  const both = designFeedbackMessage({ choice, comments: [{ design: choice, text: "Darker" }] });
  assert.match(both, /^I chose the design "Home, variant B" \(home-b, version 3\)\. Continue from this one\.\n\nA comment on the designs:/);
  assert.deepEqual(chosenDesign(["hi", designFeedbackMessage({ choice: { id: "a", version: 1, title: "A" }, comments: [] }), both, "thanks"]), {
    id: "home-b",
    version: 3,
  });
  assert.equal(chosenDesign(['I chose the design "x" (y, version 1). Continue from this one. And more']), null);
});

test("taking a choice back clears it until the next choice, and reads back as its own feedback", () => {
  const choice = { id: "home-b", version: 3, title: "Home, variant B" };
  const chose = designFeedbackMessage({ choice, comments: [] });
  const took = designFeedbackMessage({ unchoice: choice, comments: [] });
  assert.equal(took, `I took back my choice of the design "Home, variant B" (home-b, version 3). Don't continue from it.`);
  assert.equal(chosenDesign([chose, took]), null);
  assert.equal(chosenDesign([chose, took, "thanks"]), null);
  assert.deepEqual(chosenDesign([took, chose]), { id: "home-b", version: 3 });
  const other = designFeedbackMessage({ choice: { id: "home-a", version: 1, title: "Home, variant A" }, comments: [] });
  assert.deepEqual(chosenDesign([chose, other, took]), { id: "home-a", version: 1 });
  assert.deepEqual(chosenDesign([other, chose, designFeedbackMessage({ unchoice: { ...choice, version: 2 }, comments: [] })]), { id: "home-b", version: 3 });
  assert.deepEqual(parseDesignFeedback(took), { choice: null, unchoice: choice, comments: [] });
  assert.equal(designFeedbackText({ choice: null, unchoice: choice, comments: [] }), "Took back the choice of Home, variant B (version 3).");
  assert.equal(parseDesignFeedback(`${took} And more`), null);
});

test("a reply shows each design once, at the newest version it made", () => {
  const show = (id: string, version: number) => ({
    id: `${id}${version}`,
    kind: "artifact" as const,
    title: "Showed",
    status: "done" as const,
    offset: 0,
    artifact: { id, version, title: id },
  });
  const reply = replyActivity("Three designs.", [show("home", 1), show("alt-b", 1), show("home", 2), show("alt-c", 1)]);
  assert.deepEqual(
    reply.artifacts.map((step) => [step.artifact.id, step.artifact.version]),
    [
      ["home", 2],
      ["alt-b", 1],
      ["alt-c", 1],
    ],
  );
});

test("feedback reads back from its message, and nothing else does", () => {
  const choice = { id: "home", version: 2, title: 'Home "B"' };
  const comments = [
    { design: { id: "login", version: 1, title: "Login" }, x: 0.55, y: 0.38, text: "I don't like this yellow" },
    { design: choice, text: "More air: here" },
  ];
  assert.deepEqual(parseDesignFeedback(designFeedbackMessage({ choice, comments })), { choice, comments });
  assert.deepEqual(parseDesignFeedback(designFeedbackMessage({ choice, comments: [] })), { choice, comments: [] });
  assert.deepEqual(parseDesignFeedback(designFeedbackMessage({ comments: [comments[0]!] })), { choice: null, comments: [comments[0]] });
  assert.equal(parseDesignFeedback("make it warmer"), null);
  assert.equal(parseDesignFeedback(`${designFeedbackMessage({ comments })}\n\nAnd one more thing`), null);
});

test("comments with ids tell the agent how to resolve them, and read back with their ids", () => {
  const design = { id: "login", version: 2, title: "Login" };
  const message = designFeedbackMessage({ comments: [{ design, x: 0.5, y: 0.25, text: "Bigger button", id: "0a1b2c3d" }] });
  assert.match(
    message,
    /^A comment on the designs:\n\n1\. \(comment 0a1b2c3d\) On the design "Login" \(login, version 2\), 50% across and 25% down: Bigger button\n\n/,
  );
  assert.match(message, /resolve it with artifact_resolve_comment and its comment id\.$/);
  assert.deepEqual(parseDesignFeedback(message)?.comments, [{ design, x: 0.5, y: 0.25, text: "Bigger button", id: "0a1b2c3d" }]);
});

test("the phone's shell frames the design with no say over the page, and loads nothing else", () => {
  const shell = artifactShell('<p class="a">"hi" & bye</p>');
  assert.match(shell, /frame-src 'none'/);
  assert.match(shell, /<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="/);
  assert.doesNotMatch(shell, /allow-same-origin|allow-top-navigation/);
  const outside = shell.replace(/srcdoc="[^"]*"/, "");
  assert.equal(outside.match(/<script>/g)?.length, 1, "the page itself runs only the go-between");
  assert.ok(outside.includes(`<script>${ARTIFACT_SHELL_SCRIPT}</script>`));
  const srcdoc = /srcdoc="([^"]*)"/.exec(shell)?.[1] ?? "";
  assert.ok(srcdoc.includes("&quot;hi&quot; &amp; bye"), srcdoc);
  assert.ok(srcdoc.includes("milagre:artifact-page"), "the framed page carries the page helper");
  assert.doesNotMatch(srcdoc, /var pele=/, "a page without diagrams doesn't carry Pele");
});

test("an Artifact page carries its helper, and Pele only when it has a Mermaid block", () => {
  const pele = "var pele={mount:function(){}}";
  const plain = artifactDocument("<p>No diagram</p>", { page: true, diagrams: pele });
  assert.ok(plain.includes(`<script>${ARTIFACT_PAGE_SCRIPT}</script>`));
  assert.ok(!plain.includes(pele));
  const drawn = artifactDocument('<pre class="mermaid">flowchart LR\n A --> B</pre>', { page: true, diagrams: pele });
  assert.ok(drawn.indexOf(`<script>${pele}</script>`) < drawn.indexOf(ARTIFACT_PAGE_SCRIPT), "Pele loads before the helper that mounts it");
  assert.equal(artifactDocument("<p>x</p>"), artifactDocument("<p>x</p>", {}), "designs get neither");
  assert.doesNotMatch(ARTIFACT_PAGE_SCRIPT, /<\/script|<!--/i);
  assert.doesNotMatch(ARTIFACT_SHELL_SCRIPT, /<\/script|<!--/i);
  assert.ok(ARTIFACT_PAGE_SCRIPT.includes(`"${ARTIFACT_PAGE}"`));
  for (const script of [ARTIFACT_PAGE_SCRIPT, ARTIFACT_SHELL_SCRIPT]) assert.equal(typeof new Function(script), "function", "the script parses");
});

test("Mermaid blocks are found the ways pages write them", () => {
  for (const html of ['<pre class="mermaid">', "<div class='diagram mermaid'>", '<pre><code class="language-mermaid">', "<pre class=mermaid>"])
    assert.equal(hasDiagrams(html), true, html);
  for (const html of ["<p>mermaid</p>", '<div class="mermaids">', '<div data-class="mermaid">']) assert.equal(hasDiagrams(html), false, html);
});

test("a page comment names the text near it, and reads back with it", () => {
  const design = { id: "explainer", title: "How it works", version: 3, format: "html" as const };
  const message = designFeedbackMessage({
    comments: [{ design, id: "0a1b2c3d", x: 0.42, y: 0.7, near: 'Why "requests"\n  queue', anchor: "main:1/p:2@0.5,0.5", text: "Add the retry timing" }],
  });
  assert.match(
    message,
    /^A comment on the artifact:\n\n1\. \(comment 0a1b2c3d\) On the artifact "How it works" \(explainer\), 42% across and 70% down, near "Why requests queue": Add the retry timing\n\n/,
  );
  assert.doesNotMatch(message, /main:1/, "the anchor is for the page, not the agent");
  assert.deepEqual(parseDesignFeedback(message)?.comments, [
    {
      design: { id: "explainer", title: "How it works", version: 1, format: "html" },
      id: "0a1b2c3d",
      x: 0.42,
      y: 0.7,
      near: "Why requests queue",
      text: "Add the retry timing",
    },
  ]);
  // Cut at 80 characters, the word the cut may have split goes too.
  assert.equal(nearText("x".repeat(70) + " tail of a long heading"), `${"x".repeat(70)} tail of\u2026`);
});

test("sent comments are numbered in the order they were sent, on each design, without deleted ones", () => {
  const numbers = sentNumbers([
    { id: "a", design: { id: "home" } },
    { id: "b", design: { id: "home" }, deletedAt: 3 },
    { id: "c", design: { id: "page" } },
    { id: "d", design: { id: "home" } },
  ]);
  assert.deepEqual(
    [...numbers],
    [
      ["a", 1],
      ["c", 1],
      ["d", 2],
    ],
  );
});

test("a download resolves only this page's attachment and treats the suggested name as a filename", () => {
  const asset = { name: "report.xlsx", hash: "a".repeat(64), size: 12, type: "application/octet-stream" };
  const desktop = "milagre-artifact://preview/123/assets/report.xlsx";
  const phone = `file:///cache/${asset.hash}`;
  for (const url of [desktop, phone]) {
    const resolve = (href: string, name = "Monthly report.xlsx") => artifactDownload([asset], { t: "download", href, name }, () => url);
    for (const href of [url, "assets/report.xlsx", "./assets/report.xlsx"]) {
      assert.deepEqual(resolve(href), { asset, name: "Monthly report.xlsx" });
      assert.deepEqual(resolve(href, ""), { asset, name: asset.name });
      assert.deepEqual(resolve(href, "../report.xlsx"), { asset, name: asset.name });
    }
    for (const href of [
      "assets/missing.xlsx",
      "milagre-artifact://preview/other/assets/report.xlsx",
      "https://example.com/assets/report.xlsx",
      "file:///elsewhere",
    ])
      assert.equal(resolve(href), null);
  }
});

test("the phone's shell passes a highlight's text on from the page to the app", () => {
  const frame = { contentWindow: {} };
  const posted: string[] = [];
  let listener: ((event: { source: unknown; data: unknown }) => void) | undefined;
  const window = {
    ReactNativeWebView: { postMessage: (data: string) => posted.push(data) },
    addEventListener: (_type: string, handler: typeof listener) => (listener = handler),
  };
  new Function("window", "document", "addEventListener", "navigator", ARTIFACT_SHELL_SCRIPT)(window, { querySelector: () => frame }, window.addEventListener, {
    userActivation: { isActive: false },
  });
  listener?.({
    source: frame.contentWindow,
    data: { milagre: ARTIFACT_PAGE, t: "press", x: 0.1, y: 0.2, sx: 4, sy: 8, a: "p:1@0,0", near: "x", q: "plan picker" },
  });
  assert.equal(JSON.parse(posted[0]!).q, "plan picker");
});

test("only the page helper's own messages, by shape, reach the viewer", () => {
  assert.deepEqual(readPageMessage({ t: "press", x: 1.4, y: 0.5, a: "p:1@0,0", near: 'a "b"', sx: 10, sy: 20 }), {
    t: "press",
    x: 1,
    y: 0.5,
    a: "p:1@0,0",
    near: "a b",
    sx: 10,
    sy: 20,
  });
  assert.deepEqual(readPageMessage({ t: "anchor", k: "k1", sx: 1, sy: 2 }), { t: "anchor", k: "k1", sx: 1, sy: 2, shown: true });
  assert.deepEqual(readPageMessage({ t: "anchor", k: "k1", sx: 1, sy: 2, sb: 20, shown: false }), { t: "anchor", k: "k1", sx: 1, sy: 2, sb: 20, shown: false });
  assert.deepEqual(readPageMessage({ t: "pin", k: "k1", sx: 1, sy: 2, sb: null }), { t: "pin", k: "k1", sx: 1, sy: 2 });
  assert.equal((readPageMessage({ t: "press", x: 0, y: 0, a: "", near: "", q: "plan", sx: 0, sy: 4, sb: 22 }) as { sb?: number }).sb, 22);
  assert.equal("sb" in (readPageMessage({ t: "press", x: 0, y: 0, a: "", near: "", sx: 0, sy: 4, sb: 22 }) ?? {}), false, "a point pin has no line");
  assert.deepEqual(readPageMessage({ t: "press", x: 0.1, y: 0.2, w: 0.3, h: 1.5, a: "", near: "", sx: 0, sy: 4, sb: 90 }), {
    t: "press",
    x: 0.1,
    y: 0.2,
    w: 0.3,
    h: 1,
    a: "",
    near: "",
    sx: 0,
    sy: 4,
    sb: 90,
  });
  assert.deepEqual(readPageMessage({ t: "hold" }), { t: "hold" });
  assert.deepEqual(readPageMessage({ t: "zoom", dy: -3, cx: 1, cy: 2 }), { t: "zoom", dy: -3, cx: 1, cy: 2 });
  assert.equal(readPageMessage({ t: "press", x: 0, y: 0, a: "", near: "", q: "x".repeat(500), sx: 0, sy: 0 })?.t, "press");
  assert.equal((readPageMessage({ t: "press", x: 0, y: 0, a: "", near: "", q: "x".repeat(500), sx: 0, sy: 0 }) as { q?: string }).q?.length, 400);
  assert.deepEqual(readPageMessage({ t: "select", q: "", a: "p:1@0,0", near: "x" }), { t: "select", q: "", x: 0, y: 0, a: "", near: "", sx: 0, sy: 0, sb: 0 });
  for (const bad of [
    null,
    "milagre:artifact-escape",
    { t: "press", x: "1" },
    { t: "pin", sx: 1, sy: 1 },
    { t: "eval", code: "x" },
    { t: "size", sw: Infinity, cw: 1 },
  ])
    assert.equal(readPageMessage(bad), null, JSON.stringify(bad));
});

test("the phone's designs canvas runs only its own script; layer designs run none, interactive designs their own", () => {
  const page = designsCanvasShell("#1c1c1e");
  // The frames inherit the page's policy, so it is an interactive design's: pinned CDNs, no requests of its own.
  assert.ok(page.includes(`content="${DESIGN_CODE_CSP}; frame-src 'none'"`));
  assert.match(page, /background:#1c1c1e/);
  assert.equal(page.match(/<script>/g)?.length, 1, "the page runs the canvas script only");
  assert.ok(page.includes(`<script>${DESIGNS_CANVAS_SCRIPT}</script>`));
  assert.doesNotMatch(DESIGNS_CANVAS_SCRIPT, /<\/script/i);
  // Each design's frame is made by the script and sandboxed with no same origin: scripts only for an interactive one.
  assert.doesNotMatch(DESIGNS_CANVAS_SCRIPT, /allow-same-origin/);
  // Group names go in as text, never markup.
  assert.doesNotMatch(DESIGNS_CANVAS_SCRIPT, /\.innerHTML=(?!DRAW)/);
  assert.match(designsCanvasShell("red;}body{x:y"), /background:#f2f2f2/, "only a plain color reaches the style");
});

type Stub = { nodeType: 1; tagName: string; type?: string; style: Record<string, string>; parentElement: Stub | null; [key: string]: unknown };

function designFrame() {
  const listeners = new Map<string, ((event: Record<string, unknown>) => void)[]>();
  const sent: Record<string, unknown>[] = [];
  const parent = { postMessage: (message: Record<string, unknown>) => sent.push(message) };
  const node = (tagName: string, up: Stub | null, extra: Partial<Stub> = {}): Stub => ({
    nodeType: 1,
    tagName,
    style: {},
    parentElement: up,
    getAttribute: () => null,
    getRootNode: () => document,
    scrollHeight: 0,
    clientHeight: 0,
    scrollWidth: 0,
    clientWidth: 0,
    ...extra,
  });
  const html = node("HTML", null, { classList: { toggle: () => {} }, appendChild: () => {} });
  const body = node("BODY", html);
  const document = { documentElement: html, body, head: html, createElement: () => ({ textContent: "", parentNode: null }) };
  const listen = (type: string, fn: (event: Record<string, unknown>) => void) => listeners.set(type, [...(listeners.get(type) ?? []), fn]);
  new Function("addEventListener", "parent", "document", "getComputedStyle", "performance", DESIGN_FRAME_ROUTER)(
    listen,
    parent,
    document,
    (el: Stub) => el.style,
    { timeOrigin: 0 },
  );
  const fire = (type: string, fields: Record<string, unknown>) => {
    let halted = false;
    const event = { type, timeStamp: 0, preventDefault: () => (halted = true), stopImmediatePropagation: () => {}, ...fields };
    for (const fn of listeners.get(type) ?? []) fn(event);
    return halted;
  };
  const comment = (on: boolean, source: unknown = parent) => fire("message", { source, data: { milagreCanvas: 1, t: "comment", on } });
  return { node, html, body, fire, sent, comment, parent };
}

test("while commenting, a drag on a design's slider, list or draggable stays with the design; any other touch goes to the canvas", () => {
  const frame = designFrame();
  const plain = frame.node("DIV", frame.body);
  const range = frame.node("INPUT", frame.body, { type: "range" });
  const thumb = frame.node("DIV", null, { getRootNode: () => ({ host: range }) });
  const list = frame.node("DIV", frame.body, { style: { overflowY: "auto" }, scrollHeight: 900, clientHeight: 300 });
  const row = frame.node("DIV", list);
  const knob = frame.node("DIV", frame.body, { style: { touchAction: "none" } });
  const press = (target: Stub, pointerId = 1) => frame.fire("pointerdown", { target, pointerId, clientX: 5, clientY: 6, screenX: 50, screenY: 60 });

  assert.equal(press(plain), false, "a design that isn't being commented on gets its touches");
  assert.equal(frame.fire("click", { target: plain }), false);
  assert.equal(frame.sent.length, 0);

  frame.comment(true, {});
  assert.equal(press(plain), false, "only the canvas turns commenting on");
  frame.fire("pointerup", { target: plain, pointerId: 1 });

  frame.comment(true);
  assert.equal(press(plain), true, "a touch on plain content never reaches the design");
  assert.equal(frame.fire("pointermove", { target: plain, pointerId: 1, clientX: 9, clientY: 9, screenX: 90, screenY: 90 }), true);
  assert.equal(frame.fire("pointerup", { target: plain, pointerId: 1, clientX: 9, clientY: 9, screenX: 90, screenY: 90 }), true);
  assert.deepEqual(
    frame.sent.map(({ t, live, sx }) => ({ t, live, sx })),
    [
      { t: "down", live: false, sx: 50 },
      { t: "move", live: false, sx: 90 },
      { t: "up", live: false, sx: 90 },
    ],
  );
  assert.equal(frame.fire("click", { target: plain }), true, "a tap pins a comment instead of clicking the design");
  assert.equal(frame.fire("touchstart", { changedTouches: [{ identifier: 3, target: plain }] }), true);
  assert.equal(frame.fire("touchend", { changedTouches: [{ identifier: 3, target: plain }] }), true);

  for (const target of [range, row, knob]) {
    frame.sent.length = 0;
    assert.equal(press(target, 2), false, target.tagName);
    assert.equal(frame.fire("pointermove", { target, pointerId: 2 }), false);
    frame.fire("pointerup", { target, pointerId: 2 });
    assert.deepEqual(
      frame.sent.map(({ t, live }) => ({ t, live })),
      [
        { t: "down", live: true },
        { t: "move", live: true },
        { t: "up", live: true },
      ],
      "the canvas hears it only to tell a tap from a drag",
    );
  }
  assert.equal(frame.fire("touchstart", { changedTouches: [{ identifier: 4, target: thumb }] }), false, "a slider's thumb sits in its own shadow tree");

  frame.html.scrollHeight = 2000;
  frame.html.clientHeight = 844;
  assert.equal(press(plain, 7), false, "a design whose page scrolls keeps the swipe to scroll it");
  frame.fire("pointerup", { target: plain, pointerId: 7 });
  frame.sent.length = 0;
  press(plain, 9);
  frame.fire("pointermove", { target: plain, pointerId: 9, clientX: 7, clientY: 8, screenX: 70, screenY: 80 });
  assert.equal(press(plain, 10), true, "a second finger on a page that scrolls pinches the canvas");
  assert.equal(
    frame.fire("pointermove", { target: plain, pointerId: 9, clientX: 1, clientY: 1, screenX: 10, screenY: 10 }),
    true,
    "and takes the first finger with it",
  );
  assert.deepEqual(
    frame.sent.map(({ t, id, live, sx }) => ({ t, id, live, sx })),
    [
      { t: "down", id: 9, live: true, sx: 50 },
      { t: "move", id: 9, live: true, sx: 70 },
      { t: "cancel", id: 9, live: true, sx: 70 },
      { t: "down", id: 9, live: false, sx: 70 },
      { t: "down", id: 10, live: false, sx: 50 },
      { t: "move", id: 9, live: false, sx: 10 },
    ],
  );
  frame.fire("pointerup", { target: plain, pointerId: 9 });
  frame.fire("pointerup", { target: plain, pointerId: 10 });
  assert.equal(frame.fire("touchstart", { changedTouches: [{ identifier: 11, target: plain }], touches: [{ identifier: 11, target: plain }] }), false);
  assert.equal(
    frame.fire("touchstart", {
      changedTouches: [{ identifier: 12, target: plain }],
      touches: [
        { identifier: 11, target: plain },
        { identifier: 12, target: plain },
      ],
    }),
    true,
    "two fingers on the page never scroll or zoom the design",
  );
  assert.equal(frame.fire("touchmove", { changedTouches: [{ identifier: 11, target: plain }] }), true);
  frame.fire("touchend", { changedTouches: [{ identifier: 11 }, { identifier: 12 }] });
  frame.sent.length = 0;
  press(plain, 15);
  assert.equal(frame.fire("touchstart", { changedTouches: [{ identifier: 16, target: plain }], touches: [{ identifier: 16, target: plain }] }), false);
  assert.equal(frame.sent.at(-1)?.page, true, "the canvas learns the touch only scrolls the page, so a hold can still mark");
  frame.fire("message", { source: {}, data: { milagreCanvas: 1, t: "seize", id: 15 } });
  assert.equal(frame.fire("pointermove", { target: plain, pointerId: 15 }), false, "only the canvas takes a touch back");
  frame.fire("message", { source: frame.parent, data: { milagreCanvas: 1, t: "seize", id: 15 } });
  assert.equal(
    frame.fire("pointermove", { target: plain, pointerId: 15, clientX: 30, clientY: 30, screenX: 300, screenY: 300 }),
    true,
    "a held touch marks instead of scrolling",
  );
  assert.equal(frame.fire("touchmove", { changedTouches: [{ identifier: 16, target: plain }] }), true);
  assert.deepEqual(
    frame.sent.slice(-1).map(({ t, live, sx }) => ({ t, live, sx })),
    [{ t: "move", live: false, sx: 300 }],
  );
  assert.equal(press(plain, 17), true, "a second finger after a hold pinches the canvas");
  assert.deepEqual(
    frame.sent.slice(-1).map(({ t, id, live }) => ({ t, id, live })),
    [{ t: "down", id: 17, live: false }],
  );
  frame.fire("pointerup", { target: plain, pointerId: 17 });
  frame.fire("pointerup", { target: plain, pointerId: 15 });
  frame.fire("touchend", { changedTouches: [{ identifier: 16 }] });
  assert.equal(
    frame.fire("touchstart", {
      changedTouches: [{ identifier: 13, target: row }],
      touches: [
        { identifier: 13, target: row },
        { identifier: 14, target: plain },
      ],
    }),
    false,
    "a finger on the list keeps both with the design",
  );
  frame.html.style.overflowY = "hidden";
  assert.equal(press(plain, 8), true, "unless the page can't scroll");
  frame.fire("pointerup", { target: plain, pointerId: 8 });
  frame.html.scrollHeight = 844;

  frame.sent.length = 0;
  press(plain, 5);
  frame.comment(false);
  assert.equal(frame.fire("pointerup", { target: plain, pointerId: 5 }), true, "a drag under way when commenting stops still ends on the canvas");
  assert.deepEqual(
    frame.sent.map(({ t }) => t),
    ["down", "up"],
  );
  assert.equal(press(plain, 6), false);
});

test("a marked area and highlighted text ride with the comment and read back", () => {
  const home = { id: "home", version: 2, title: "Home" };
  const page = { id: "explainer", title: "How it works", version: 3, format: "html" as const };
  const message = designFeedbackMessage({
    comments: [
      { design: home, id: "0a1b2c3d", x: 0.5, y: 0.25, w: 0.304, h: 0.1, nodeId: "reps", text: "Step by 1" },
      { design: page, id: "1a2b3c4d", x: 0.4, y: 0.6, quote: 'People who "log" early\n  come back', near: "What moved", text: "Is this causal?" },
    ],
  });
  assert.match(message, /On the design "Home" \(home, version 2\), 50% across and 25% down, 30% wide and 10% tall, layer "reps": Step by 1/);
  assert.match(
    message,
    /On the artifact "How it works" \(explainer\), 40% across and 60% down, on the text "People who log early come back", near "What moved": Is this causal\?/,
  );
  assert.deepEqual(
    parseDesignFeedback(message)?.comments.map(({ w, h, quote }) => ({ w, h, quote })),
    [
      { w: 0.3, h: 0.1, quote: undefined },
      { w: undefined, h: undefined, quote: "People who log early come back" },
    ],
  );
});

test("a reply on a comment names it and what it said, and reads back; other messages don't", () => {
  const home = { id: "home", version: 2, title: "Home" };
  const message = commentReplyMessage({ id: "0a1b2c3d", design: home, text: 'Make the "Log" button bigger' }, "  And darker, please.\nThanks ");
  assert.match(
    message,
    /^A reply on comment 0a1b2c3d on the design "Home" \(home, version 2\), which said "Make the Log button bigger": And darker, please\.\nThanks\n\n/,
  );
  assert.match(message, /artifact_reply_comment/);
  assert.deepEqual(parseCommentReply(message), { id: "0a1b2c3d", design: home, said: "Make the Log button bigger", text: "And darker, please.\nThanks" });
  const page = { id: "explainer", title: "How it works", version: 3, format: "html" as const };
  assert.deepEqual(parseCommentReply(commentReplyMessage({ id: "1a2b3c4d", design: page, text: "Why?" }, "Still unclear"))?.design, { ...page, version: 1 });
  assert.equal(parseCommentReply("A reply on comment 0a1b2c3d on the design: hi"), null);
  assert.equal(parseDesignFeedback(message), null);
  assert.equal(designActivity([{ title: REPLIED_STEP, status: "done" }], [message]), 2);
});

test("resolutions are read again only when a comment resolves or feedback is sent", () => {
  const home = { id: "home", version: 1, title: "Home" };
  const feedback = designFeedbackMessage({ comments: [{ design: home, text: "Bigger", id: newCommentId() }] });
  const steps = [
    { title: "Read a file", status: "done" },
    { title: RESOLVED_STEP, status: "running" },
  ];
  const before = designActivity(steps, ["hi", feedback]);
  assert.equal(
    designActivity([...steps, { title: "Edited a file", status: "done" }], ["hi", feedback, "more"]),
    before,
    "other steps and messages don't count",
  );
  assert.equal(designActivity([steps[0]!, { title: RESOLVED_STEP, status: "done" }], ["hi", feedback]), before + 1);
  assert.equal(designActivity(steps, ["hi", feedback, feedback]), before + 1);
  assert.match(newCommentId(), /^[a-f0-9]{8}$/);
  assert.deepEqual(
    [
      ...resolutionNotes([
        { id: "a", design: home, text: "x", createdAt: 1, resolved: { note: "Done", at: 2 } },
        { id: "b", design: home, text: "y", createdAt: 1 },
      ]),
    ],
    [["a", "Done"]],
  );
});

test("HTML feedback requests in-place Artifact edits without design versions or design-tool instructions", () => {
  const comment = {
    id: "1234abcd",
    design: { id: "explanation", title: "How it works", version: 7, format: "html" as const },
    text: "Explain the final step",
    x: 0.2,
    y: 0.3,
  };
  const message = designFeedbackMessage({ comments: [comment] });
  assert.match(message, /On the artifact "How it works" \(explanation\)/);
  assert.match(message, /artifact_read.*artifact_show/);
  assert.doesNotMatch(message, /version|design_read|design_apply/);
  const parsed = parseDesignFeedback(message)!;
  assert.equal(parsed.comments[0].design.format, "html");
  assert.equal(parsed.comments[0].text, comment.text);
  assert.equal(parsed.comments[0].id, comment.id);
  assert.equal(designFeedbackText(parsed), "How it works: Explain the final step");
});

test("designGroups lays designs out one row per group, in the order each group first appears", () => {
  const rows = designGroups([
    { id: "a", group: "Onboarding" },
    { id: "b" },
    { id: "c", group: "Settings" },
    { id: "d", group: "Onboarding" },
    { id: "e", group: " " },
  ]);
  assert.deepEqual(
    rows.map((row) => [row.group, row.designs.map((design) => design.id)]),
    [
      ["Onboarding", ["a", "d"]],
      [null, ["b", "e"]],
      ["Settings", ["c"]],
    ],
  );
  assert.deepEqual(designGroups([]), []);
});

test("a comment on a tab names the tab, reads back with it, and pins sit on their own tab", () => {
  const comment = {
    design: { id: "report", version: 1, title: "Report", format: "html" as const },
    x: 0.1,
    y: 0.2,
    tab: { id: "data", title: "Raw data" },
    near: "Totals",
    id: "1234abcd",
    text: "Add units",
  };
  const message = designFeedbackMessage({ comments: [comment] });
  assert.match(message, /On the artifact "Report" \(report\), 10% across and 20% down, on the tab data \("Raw data"\), near "Totals": Add units/);
  assert.deepEqual(parseDesignFeedback(message)?.comments, [comment]);

  const page = {
    title: "Report",
    html: "<p>A</p>",
    tabs: [
      { id: "overview", title: "Overview", html: "<p>A</p>" },
      { id: "data", title: "Raw data", html: "<p>B</p>" },
    ],
  };
  assert.equal(artifactTab(page, "data").html, "<p>B</p>");
  assert.equal(artifactTab(page, "gone").id, "overview");
  assert.deepEqual(artifactTab({ title: "One", html: "<p>One</p>" }), { id: "", title: "One", html: "<p>One</p>" });
  assert.equal(onArtifactTab(comment, page, page.tabs[1]!), true);
  assert.equal(onArtifactTab(comment, page, page.tabs[0]!), false);
  assert.equal(onArtifactTab({}, page, page.tabs[0]!), true, "a pin from before tabs sits on the first");
  assert.equal(onArtifactTab({}, { title: "One", html: "" }, artifactTab({ title: "One", html: "" })), true);
});

test("a library version names the Chat that saved it, or says it was this one", () => {
  const design = {
    edits: [
      { version: 1, chatId: "/p#2", chat: "Login flow", agent: "Codex", at: 1 },
      { version: 2, chatId: "/p#5", agent: "Claude", at: 2 },
      { version: 3, at: 3 },
    ],
  };
  assert.equal(libraryEditLabel(design, 1, "/p#5"), "Edited in Login flow · Codex");
  assert.equal(libraryEditLabel(design, 2, "/p#5"), "Edited here · Claude", "an untitled Chat that is the open one");
  assert.equal(libraryEditLabel(design, 2, "/p#2"), "Edited in another Chat · Claude");
  assert.equal(libraryEditLabel(design, 3, "/p#5"), "Edited in Designs", "renamed on the Project's Design library page");
  assert.equal(libraryEditLabel(design, 4), "");
});

test("a library card says its version, who saved it and when", () => {
  const edits = [
    { version: 1, chatId: "/p#2", chat: "Login flow", agent: "Codex", at: 0 },
    { version: 2, at: 60_000 },
  ];
  assert.equal(libraryCardLine({ version: 1, edits: edits.slice(0, 1) }, 2 * 3_600_000), "v1 · Edited in Login flow · Codex · 2 h ago");
  assert.equal(libraryCardLine({ version: 2, edits }, 90_000), "v2 · Edited in Designs · just now");
  assert.equal(libraryCardLine({ version: 3, edits: [] }, 0), "v3");
});

test("Recent edits list the library's designs by their last edit, newest first, with their page", () => {
  const entry = (id: string, page: string, at: number[]) =>
    ({ id, page, title: id, version: at.length, format: "design", edits: at.map((time, index) => ({ version: index + 1, at: time })) }) as DesignLibraryEntry;
  const iphone = { id: "iphone", name: "iPhone", designs: [entry("home", "iphone", [10, 50]), entry("old", "iphone", [5])] };
  const watch = { id: "watch", name: "Watch", designs: [entry("rings", "watch", [30]), entry("none", "watch", [])] };
  const recent = libraryRecent({ pages: [iphone, watch] }, 2);
  assert.deepEqual(
    recent.map(({ design, page }) => [design.id, page.name]),
    [
      ["home", "iPhone"],
      ["rings", "Watch"],
    ],
  );
  assert.deepEqual(libraryRecent(null, 3), []);
  const edits = [
    { version: 1, chatId: "/p#2", chat: "Login flow", agent: "Codex", at: 0 },
    { version: 2, at: 60_000 },
  ];
  assert.equal(libraryRecentLine({ edits: edits.slice(0, 1) }, 2 * 3_600_000), "Codex in Login flow · 2 h ago");
  assert.equal(libraryRecentLine({ edits }, 90_000), "Designs · just now");
  assert.equal(libraryRecentLine({ edits: [{ version: 1, chatId: "/p#3", at: 0 }] }, 0), "Another Chat · just now");
  assert.equal(libraryRecentLine({ edits: [] }, 0), "");
});

const shareNow = 1_780_000_000_000;
const shareOf = (extra: Partial<DesignPageShare> = {}): DesignPageShare => ({
  id: "a",
  url: "https://share.milagre.cloud/s/a",
  title: "Chat",
  createdAt: shareNow - 10 * 60_000,
  designCount: 2,
  ...extra,
});

test("a link's status line says whether it follows the agent and when it last changed", () => {
  assert.equal(shareStatusLine(shareOf({ live: true }), shareNow), "Live · published 10 min ago");
  assert.equal(shareStatusLine(shareOf({ live: true, updatedAt: shareNow - 2 * 60_000 }), shareNow), "Live · updated 2 min ago");
  assert.equal(shareStatusLine(shareOf({ live: true, updatedAt: shareNow - 5_000 }), shareNow), "Live · updated just now");
  assert.equal(shareTone(shareOf({ live: true })), "green");
});

test("paused, retrying and frozen links each say so", () => {
  assert.equal(shareStatusLine(shareOf({ live: true, paused: true }), shareNow), "Paused");
  assert.equal(
    shareStatusLine(shareOf({ live: true, stale: true, lastError: "The sharing service could not be reached." }), shareNow),
    "Couldn't update: The sharing service could not be reached. Retrying.",
  );
  assert.equal(shareStatusLine(shareOf({ live: true, stale: true }), shareNow), "Couldn't update yet. Retrying.");
  assert.equal(shareTone(shareOf({ live: true, stale: true })), "red");
  assert.equal(shareStatusLine(shareOf({ live: true, updatedAt: shareNow - 3 * 3_600_000 }), shareNow), "Live · updated 3 h ago");
  assert.equal(shareStatusLine(shareOf(), shareNow), "Snapshot · published 10 min ago");
  assert.equal(shareTone(shareOf()), "muted");
});

test("a day-old link says yesterday, an older one how many days ago", () => {
  assert.equal(shareStatusLine(shareOf({ live: true, updatedAt: shareNow - 26 * 3_600_000 }), shareNow), "Live · updated yesterday");
  assert.equal(shareStatusLine(shareOf({ live: true, updatedAt: shareNow - 3 * 86_400_000 }), shareNow), "Live · updated 3 days ago");
});

test("Published pages rows name each link's scope and state", () => {
  assert.deepEqual((["workspace", "design", "selection", "artifacts", "designs", undefined] as const).map(shareScopeLabel), [
    "Workspace",
    "Design",
    "Presentation",
    "Page",
    "Designs",
    "Designs",
  ]);
  assert.equal(shareStateLabel(shareOf({ live: true })), "Live");
  assert.equal(shareStateLabel(shareOf({ live: true, paused: true })), "Paused");
  assert.equal(shareStateLabel(shareOf()), "Snapshot");
  assert.equal(shareStateLabel(shareOf({ live: true, revoked: true })), "Revoked");
});

test("each scope warns what the link shows", () => {
  assert.equal(shareSheetTitle("workspace"), "Share");
  assert.equal(shareSheetTitle("design"), "Share this design");
  assert.equal(shareSheetTitle("artifacts"), "Share this page");
  assert.equal(shareSheetTitle("selection"), "Share as a presentation");
  assert.equal(shareSheetTitle(undefined), "Share");
  assert.match(sharePublicNotice("selection", false, 3), /the 3 selected designs, one at a time in the order you picked them, and nothing else in this Chat\./);
  assert.match(sharePublicNotice("selection", false, 1), /the selected design, and nothing else/);
  assert.match(sharePublicNotice("workspace"), /^Anyone with the link can see every design and the page.*keeps updating as the agent works\.$/);
  assert.match(sharePublicNotice("design"), /this design\./);
  assert.match(sharePublicNotice("artifacts", true), /Share again for a link that keeps updating/);
  assert.match(sharePublicNotice("design"), /SF Symbols show as Inter, Source Serif and Lucide icons/, "design links name the swapped Apple fonts");
  assert.doesNotMatch(sharePublicNotice("artifacts"), /SF fonts/, "the HTML page draws no design fonts");
});
