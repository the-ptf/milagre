// Run with node scripts/test-artifacts.cjs. Checks that a design an agent shows with design_show is a card in the
// reply, outside the folded activity, with a sandboxed preview that can't make requests of its own; that Open docks a
// canvas of every design of the Chat beside it, where frames follow revisions and step back through versions, and the
// user can zoom, choose a design and pin comments for the agent; and where the canvas sits as the layout changes. The
// Chat runs in a Worktree, as most do: designs are still read through the Project's key, which is all the daemon knows.
// Set MILAGRE_SCREENSHOT_DIR to keep screenshots.
const assert = require("node:assert/strict");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { fixtureCheck, runCheck, tempProfile } = require("./electron-check.cjs");

const design = (version, accent) => ({
  schemaVersion: 1,
  width: 1280,
  height: 800,
  background: "#f4f1ec",
  nodes: [
    {
      id: "card",
      type: "frame",
      x: 438,
      y: 213,
      width: 404,
      height: 374,
      fill: "#ffffff",
      radius: 18,
    },
    {
      id: "heading",
      parentId: "card",
      type: "text",
      x: 32,
      y: 32,
      width: 340,
      height: 34,
      text: "Welcome back",
      fontSize: 24,
      fontWeight: 700,
      fill: "#282420",
    },
    {
      id: "caption",
      parentId: "card",
      type: "text",
      x: 32,
      y: 72,
      width: 340,
      height: 24,
      text: `Version ${version} of the login screen`,
      fontSize: 16,
      fill: "#6b6560",
    },
    {
      id: "email",
      parentId: "card",
      type: "rectangle",
      x: 32,
      y: 120,
      width: 340,
      height: 46,
      fill: "#ffffff",
      stroke: "#e3ded7",
      strokeWidth: 1,
      radius: 10,
    },
    {
      id: "email-label",
      parentId: "card",
      type: "text",
      x: 46,
      y: 132,
      width: 310,
      height: 22,
      text: "Email",
      fontSize: 15,
      fill: "#6b6560",
    },
    {
      id: "password",
      parentId: "card",
      type: "rectangle",
      x: 32,
      y: 178,
      width: 340,
      height: 46,
      fill: "#ffffff",
      stroke: "#e3ded7",
      strokeWidth: 1,
      radius: 10,
    },
    {
      id: "password-label",
      parentId: "card",
      type: "text",
      x: 46,
      y: 190,
      width: 310,
      height: 22,
      text: "Password",
      fontSize: 15,
      fill: "#6b6560",
    },
    {
      id: "submit",
      parentId: "card",
      type: "rectangle",
      x: 32,
      y: 248,
      width: 340,
      height: 46,
      fill: accent,
      radius: 10,
    },
    {
      id: "submit-label",
      parentId: "card",
      type: "text",
      x: 46,
      y: 260,
      width: 310,
      height: 22,
      text: "Sign in",
      fontSize: 15,
      fontWeight: 600,
      textAlign: "center",
      fill: "#ffffff",
    },
  ],
});
const phone = {
  schemaVersion: 1,
  width: 390,
  height: 844,
  tokens: { screen: { light: "#1f2a24", dark: "#050806" } },
  background: "$screen",
  nodes: [
    {
      id: "greeting",
      type: "text",
      x: 24,
      y: 48,
      width: 342,
      height: 40,
      text: "Good morning",
      fontSize: 32,
      fontWeight: 700,
      fill: "#ffffff",
    },
    ...["Drink water", "Morning run", "Read 20 pages"].flatMap((text, index) => [
      {
        id: `habit-${index}`,
        type: "rectangle",
        x: 24,
        y: 112 + index * 74,
        width: 342,
        height: 62,
        fill: "#ffffff14",
        radius: 16,
      },
      {
        id: `habit-label-${index}`,
        type: "text",
        x: 42,
        y: 130 + index * 74,
        width: 306,
        height: 26,
        text,
        fontSize: 17,
        fill: "#ffffff",
      },
    ]),
  ],
};

const reportLink = `<style>
.download { display:inline-block; padding:12px 20px; border-radius:8px; background:#2454c6; color:white; font:600 15px system-ui; text-decoration:none }
.download:hover { background:#193e99 }
.download:focus-visible { outline:3px solid #2454c6; outline-offset:3px }
</style>
<a class="download" href="assets/report.xlsx" download="Monthly report.xlsx"><span>Download workbook</span></a>
<script>
addEventListener("message", event => {
  if (event.data !== "test-download-focus") return;
  const link = document.querySelector("a[download]");
  link.focus();
  const style = getComputedStyle(link);
  parent.postMessage({ type: "test-download-focused", display: style.display, radius: style.borderRadius }, "*");
});
</script>`;

const fixture = `
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { ChatComposer } from "/src/components/ChatComposer";
import { PanelToggles, useSidePanel } from "/src/components/agents/PanelToggles";
import { useSidePanelRoom } from "/src/components/agents/dock-area";
import { ChangesToggle } from "/src/components/changes/ChangesChrome";
import { designHtml } from "@milagre/shared/design";
import { designFeedbackMessage } from "@milagre/shared/artifact";
import { defaultKeybindings, withCommandRules } from "@milagre/shared/keybindings";
import { MODEL_CATALOG, capabilityFor } from "/src/model";
import "/src/styles.css";
import { createDraftStore } from "/src/lib/draft-store";
const draftStore = createDraftStore();
const noop = () => {};
const designs = { 1: ${JSON.stringify(design(1, "#8a7f74"))}, 2: ${JSON.stringify(design(2, "#2f6f4f"))}, 3: ${JSON.stringify(design(3, "#c2410c"))} };
const home = ${JSON.stringify(phone)};
window.calls = [];
window.shareCalls = [];
window.shares = [];
window.milagre = {
  onKeybindings: (apply) => {
    window.setSendKey = (key, override) => {
      const rules = withCommandRules(defaultKeybindings(), "chat.sendStay", key ? [{ key }] : []);
      if (override) rules.unshift({ key: override, command: "chat.find" });
      apply({ path: "", issues: [], rules });
    };
    return noop;
  },
  listEditors: async () => [],
  artifacts: {
    sharingStatus: async () => {
      if (window.holdHealth) await new Promise((resolve) => { window.finishHealth = resolve; });
      return window.sharingOffline ? { available: false, reason: "The sharing service could not be reached." } : { available: true };
    },
    // Like the host: a scope has one current link, its newest; sharing again updates a live one and replaces a snapshot
    // with a new live link.
    pageShares: async ({ chatId, kind = "workspace", designId }) => {
      window.shareCalls.push(["list", chatId, kind, designId ?? null]);
      if (window.shareListError) throw new Error("Sharing is unavailable. Try again.");
      return window.shares.filter(share => (share.kind ?? "designs") === kind && (share.designId ?? null) === (designId ?? null) && !share.revoked).slice(0, 1);
    },
    sharePage: async (input) => {
      window.shareCalls.push(["publish", input]);
      if (window.sharePublishError) throw new Error("Publish failed. Try again.");
      if (window.holdPublish) await new Promise((resolve) => { window.finishPublish = resolve; });
      const same = (share) => (share.kind ?? "designs") === input.kind && (share.designId ?? null) === (input.designId ?? null) && !share.revoked;
      const current = window.shares.find(same);
      if (current?.live && !window.uncertainShare) {
        const wasPublished = !current.pending;
        delete current.pending;
        delete current.stale;
        delete current.lastError;
        Object.assign(current, wasPublished ? { updatedAt: Date.now() } : {});
        return { ...current };
      }
      const id = "link-" + (window.shares.length + 1);
      const row = { id, url: "https://share.milagre.cloud/s/" + id, title: "Login screens", createdAt: Date.now(), designCount: input.kind === "artifacts" ? 1 : 2, kind: input.kind, live: true, ...(input.designId ? { designId: input.designId } : {}) };
      if (window.uncertainShare) row.pending = true;
      window.shares.unshift(row);
      if (window.uncertainShare) throw new Error("Publication could not be confirmed.");
      return row;
    },
    setPageSharePaused: async ({ chatId, id, paused }) => {
      window.shareCalls.push(["pause", chatId, id, paused]);
      const row = window.shares.find((share) => share.id === id);
      row.paused = paused;
      if (!paused) Object.assign(row, { updatedAt: Date.now() });
      return { ...row };
    },
    revokePageShare: async ({ chatId, id }) => {
      window.shareCalls.push(["revoke", chatId, id]);
      if (window.shareRevokeError) throw new Error("Revoke failed. Try again.");
      window.shares = window.shares.map((row) => row.id === id ? { ...row, revoked: true } : row);
    },
    list: async () => [
      { id: "login", version: window.latest, title: "Login screen, warmer", format: "design", versions: window.latest, width: 1280, height: 800, ...(window.groups?.login ? { group: window.groups.login } : {}) },
      { id: "home", version: 1, title: "Home", format: "design", versions: 1, width: 390, height: 844, ...(window.groups?.home ? { group: window.groups.home } : {}) },
      { id: window.htmlId ?? "legacy", version: window.htmlVersion ?? 1, title: "Explanation", format: "html", versions: 1, width: 1280, height: 800 },
    ].filter((ref) => !(window.deletedIds ?? []).includes(ref.id)),
    delete: async ({ id }) => {
      window.deletedIds = [...(window.deletedIds ?? []), id];
      return { id };
    },
    addComments: async ({ comments }) => {
      const added = comments.map((comment) => ({ ...comment, createdAt: Date.now() - 120_000 }));
      window.kept = [...(window.kept ?? []), ...added];
      return added;
    },
    comments: async () => window.kept ?? [],
    replyComment: async ({ id, text }) => {
      window.kept = window.kept.map((comment) => (comment.id === id ? { ...comment, resolved: undefined, replies: [...(comment.replies ?? []), { from: "user", text, at: 3 }] } : comment));
      return window.kept.find((comment) => comment.id === id);
    },
    updateComment: async ({ id, text, resolved }) => {
      window.kept = window.kept.map((comment) =>
        comment.id !== id ? comment : { ...comment, ...(text ? { text } : {}), resolved: resolved === undefined ? comment.resolved : resolved ? { note: "", at: 4, by: "user" } : undefined },
      );
      return window.kept.find((comment) => comment.id === id);
    },
    deleteComment: async ({ id }) => {
      window.kept = window.kept.map((comment) => (comment.id === id ? { ...comment, text: "", replies: undefined, deletedAt: 5 } : comment));
      return { id };
    },
    // Like the host's Project library: its own copy of a design, on a named page, with who saved each version.
    library: async ({ chatId }) => {
      window.libraryCalls.push(["list", chatId]);
      const pages = [...new Set(window.libraryDesigns.map((entry) => entry.page))];
      return { pages: pages.map((page) => ({ id: page, name: window.libraryPages[page], designs: window.libraryDesigns.filter((entry) => entry.page === page) })) };
    },
    addToLibrary: async (request) => {
      window.libraryCalls.push(["add", request]);
      const page = request.page.toLowerCase();
      window.libraryPages[page] = request.page;
      const entry = { id: "library:" + request.designId, version: 1, versions: 1, title: "Home", format: "design", width: 390, height: 844, page, edits: [{ version: 1, chatId: request.chatId, chat: "Login screens", agent: "Claude", at: 1 }] };
      window.libraryDesigns = [...window.libraryDesigns, entry];
      window.libraryListeners.forEach((listener) => listener({ projectPath: "milagre-link:fixture" }));
      return entry;
    },
    onLibraryChanged: (listener) => {
      window.libraryListeners.add(listener);
      return () => window.libraryListeners.delete(listener);
    },
    asset: async ({ chatId, name, offset }) => {
      if (chatId !== "milagre-link:fixture#1" || name !== "report.xlsx") throw new Error("Unknown attachment");
      return { offset, hash: "a".repeat(64), size: 4, base64: offset === 0 ? "UEs=" : "AP8=" };
    },
    get: async ({ chatId, id, version }) => {
      window.calls.push([chatId, id, version ?? null]);
      // As the daemon: a key under a Worktree's path is no open Chat.
      if (chatId !== "milagre-link:fixture#1") throw new Error("Open an existing Chat before showing a design.");
      if (id === "home") return { id, version: 1, title: "Home", versions: 1, latest: 1, width: 390, height: 844, format: "design", document: home, html: designHtml(home) };
      const kept = window.libraryDesigns.find((entry) => entry.id === id);
      if (kept) return { ...kept, version: version ?? kept.version, latest: kept.version, document: home, html: designHtml(home) };
      if (id === "legacy" || id === "current-artifact") return { id: window.htmlId ?? "legacy", version: window.htmlVersion ?? 1, title: "Explanation", format: "html", versions: 1, latest: window.htmlVersion ?? 1, width: 1280, height: 800, ...(window.htmlTabs ? { tabs: window.htmlTabs } : {}), html: "<!doctype html><h1>How this works " + (window.htmlVersion ?? 1) + "</h1>" + ${JSON.stringify(reportLink)}, assets: [{ name: "report.xlsx", hash: "a".repeat(64), size: 4, type: "application/octet-stream" }] };
      const latest = window.latest;
      const shown = version ?? latest;
      return { id, version: shown, title: shown === 1 ? "Login screen" : "Login screen, warmer", versions: latest, latest, width: 1280, height: 800, format: "design", document: designs[shown], html: designHtml(designs[shown]) };
    },
  },
};
window.latest = 2;
window.sent = [];
window.libraryCalls = [];
window.libraryDesigns = [];
window.libraryPages = {};
window.libraryListeners = new Set();
// An agent in another Chat of the Project saves a new version of a library design; the host says the library changed.
window.libraryEdit = (id) => {
  window.libraryDesigns = window.libraryDesigns.map((entry) => entry.id === id ? { ...entry, version: entry.version + 1, versions: entry.version + 1, edits: [...entry.edits, { version: entry.version + 1, chatId: "milagre-link:fixture#2", chat: "Polish", agent: "Codex", at: 2 }] } : entry);
  window.libraryListeners.forEach((listener) => listener({ projectPath: "milagre-link:fixture" }));
};
const step = (version, offset) => ({ id: "s" + version, kind: "artifact", title: "Showed \`Login screen\`", status: "done", offset, artifact: { id: "login", format: "design", version, title: version === 1 ? "Login screen" : "Login screen, warmer" } });
function Fixture() {
  const [revised, setRevised] = useState(false);
  const [changes, setChanges] = useState(false);
  const [diff, setDiff] = useState(false);
  window.setChanges = setChanges;
  // Stand-ins for the git changes panel and a docked simulator, counted against the window's room as the real ones are.
  const [simulator, setSimulator] = useState(false);
  // Offered once the check first opens it: until then the corner has no simulator button.
  const [offered, setOffered] = useState(false);
  window.setSimulator = (open) => { setOffered(true); setSimulator(open); };
  window.simulatorOpen = simulator;
  useSidePanel("simulator", offered ? { open: simulator, toggle: () => setSimulator((open) => !open) } : null);
  useSidePanelRoom("simulator", simulator, 412, () => setSimulator(false));
  useSidePanelRoom("changes", changes, 332, () => setChanges(false));
  window.setDiff = setDiff;
  window.revise = () => { window.latest = 3; setRevised(true); };
  // The agent changes the catalog without a new version: the Chat showing a design_delete step makes the canvas read it again.
  const [catalogReads, setCatalogReads] = useState(0);
  window.rereadCatalog = () => setCatalogReads((count) => count + 1);
  const [htmlRevised, setHtmlRevised] = useState(false);
  window.reviseHtml = () => { window.htmlVersion = 2; window.htmlId = "current-artifact"; setHtmlRevised(true); };
  const [said, setSaid] = useState([]);
  window.appendFeedback = (feedback) => setSaid((current) => [...current, { text: designFeedbackMessage(feedback) }]);
  const [resolvedReply, setResolvedReply] = useState(false);
  // The agent resolves the comment, then replies: the Chat moving on is what reads the comments again.
  window.agentResolves = (note) => { window.kept = window.kept.map((comment) => ({ ...comment, resolved: { note, at: 2 }, replies: [...(comment.replies ?? []), { from: "agent", text: note, at: 2 }] })); setResolvedReply(true); };
  const onSendDesignMessage = async (text, images = []) => { window.sent.push(text); window.sentImages = [...(window.sentImages ?? []), images]; setSaid((current) => [...current, { text, images }]); return true; };
  const messages = [
    { id: 1, session_id: 1, context: null, role: "user", body: "design a login screen" },
    { id: 2, session_id: 1, context: null, role: "assistant", body: "Here is a first pass.", steps: [step(1, 0), { id: "retired", kind: "artifact", title: "Explanation", status: "done", offset: 0, artifact: { id: "legacy", version: 1, title: "Explanation" } }] },
    { id: 3, session_id: 1, context: null, role: "user", body: "warmer, please" },
    { id: 4, session_id: 1, context: null, role: "assistant", body: "Warmer greens, and the home screen.", steps: [step(2, 0), { id: "h1", kind: "artifact", title: "Showed \`Home\`", status: "done", offset: 0, artifact: { id: "home", version: 1, title: "Home" } }] },
    ...(revised ? [{ id: 5, session_id: 1, context: null, role: "assistant", body: "Orange accent.", steps: [step(3, 0)] }] : []),
    ...Array.from({ length: catalogReads }, (_, index) => ({ id: 40 + index, session_id: 1, context: null, role: "assistant", body: "Regrouped.", steps: [{ id: "reread-" + index, kind: "tool", title: "design_delete", status: "done", offset: 0 }] })),
    ...(htmlRevised ? [{ id: 31, session_id: 1, context: null, role: "assistant", body: "Updated explanation.", steps: [{ id: "html-update", kind: "artifact", status: "done", title: "Updated artifact", offset: 0, artifact: { id: "current-artifact", version: 2, title: "Explanation", format: "html" } }] }] : []),
    ...said.map(({ text, images }, index) => ({ id: 10 + index, session_id: 1, context: null, role: "user", body: text, ...(images?.length ? { images } : {}) })),
    ...(resolvedReply ? [{ id: 30, session_id: 1, context: null, role: "assistant", body: "Made it bigger.", steps: [{ id: "r1", kind: "other", title: "Resolved a design comment", status: "done", offset: 0 }] }] : []),
  ];
  // The app's layout: the chat pane inside the workspace, beside a 260px sidebar.
  return <div style={{ display: "flex", height: "100%" }}><div style={{ width: 260, flexShrink: 0, padding: "56px 12px 12px", boxSizing: "border-box" }}><aside aria-label="Workspace navigation" style={{ height: "100%" }} /></div><main data-workspace-main style={{ display: "flex", flex: 1, minWidth: 0, height: "100%" }}><div data-chat-pane className={diff ? "hidden" : undefined} style={{ flex: 1, minWidth: 0, height: "100%", padding: 12 }}>
    <ChatComposer messages={messages} onSendDesignMessage={onSendDesignMessage}
      imageDraft={{ images: [], files: [], attachFiles: noop, attachPath: noop, removeFile: noop, loading: false, error: "", onPaste: noop, clear: noop, remove: noop }}
      scopeKind="link" projectPath="/fixture/.worktrees/login" messageScope="milagre-link:fixture" agentChatId="milagre-link:fixture#1" store={draftStore} onSend={noop} isSending={false} sendBlocked={false}
      streamingText="" asking={false}
      models={MODEL_CATALOG} cliStatus={null} onModelPickerOpen={noop} selectedModel={MODEL_CATALOG[0]} onModelChange={noop}
      capability={capabilityFor(MODEL_CATALOG[0], null)} onEffortChange={noop} ultracode={false} onUltracodeChange={noop}
      fastMode={false} onFastModeChange={noop} permissionMode="auto" onPermissionModeChange={noop}
      onRecommendationSelect={noop} worktrees={[]} onWorktreeChange={noop}
      isolation="local" onIsolationChange={noop} branches={[]} baseBranch="main" onBaseBranchChange={noop} newChatError={null} />
  </div></main>{changes && <div data-changes-slot style={{ width: 300, flexShrink: 0 }} />}</div>;
}
document.documentElement.classList.add("dark");
createRoot(document.getElementById("root")).render(<><Fixture /><ChangesToggle open={false} onToggle={() => {}} /><PanelToggles right={52} /></>);
`;

async function browserChecks() {
  const { app, BrowserWindow, clipboard } = require("electron");
  // `--preview` leaves the window open on the comment layer; `frameGuard` below checks the first card's frame.
  const keepOpen = process.argv.includes("--preview");
  tempProfile(app, "milagre-artifacts-");
  await app.whenReady();
  const window = new BrowserWindow({
    width: 1280,
    height: 820,
    useContentSize: true,
    // Xvfb needs a mapped window to paint scrolled content and notify the preview's IntersectionObserver.
    show: keepOpen || process.platform === "linux",
    webPreferences: { backgroundThrottling: false },
  });
  // The app's own guard: a design's frame can't navigate away from its srcdoc.
  require("../apps/desktop/electron/links.cjs").guardNavigation(window.webContents, { appUrl: new URL(process.argv[2]).origin + "/", openExternal: () => {} });
  window.webContents.on("console-message", (details) => {
    if (details.level === "error" && !/Content Security Policy|example\.com/.test(details.message)) console.error(details.message);
  });
  // A failing script names itself: Electron's own error says only that one failed.
  const evaluate = (source) =>
    window.webContents.executeJavaScript(source).catch((error) => {
      throw new Error(`${error.message}\n  in: ${source.slice(0, 300)}`);
    });
  // 250 ms lets a transition end before the capture; at 900 ms the 35 screenshots cost the CI shard half a minute.
  async function screenshot(name) {
    if (!process.env.MILAGRE_SCREENSHOT_DIR) return;
    await delay(250);
    const fs = require("node:fs");
    fs.mkdirSync(process.env.MILAGRE_SCREENSHOT_DIR, { recursive: true });
    fs.writeFileSync(path.join(process.env.MILAGRE_SCREENSHOT_DIR, `${name}.png`), (await window.webContents.capturePage()).toPNG());
  }
  async function waitFor(source) {
    for (let attempt = 0; attempt < 200; attempt++) {
      if (await evaluate(`Promise.resolve((${source})).then(Boolean)`)) return;
      await delay(25);
    }
    throw new Error(`Timed out: ${source}`);
  }
  const cards = 'document.querySelectorAll("[data-slot=artifact-card]:not([data-artifact=legacy])")';
  const group = 'document.querySelector("[data-slot=artifact-group]")';
  const thumb = (id) => `${group}.querySelector("[data-slot=artifact-thumb][data-artifact=${id}]")`;
  const dock = 'document.querySelector("[data-slot=artifact-dock]")';
  try {
    await window.loadURL(process.argv[2]);
    // The reply that showed two designs has one card for both, a thumbnail each.
    await waitFor(
      `${cards}.length === 1 && !!${cards}[0].querySelector("iframe") && ${group}?.querySelectorAll("[data-slot=artifact-thumb] iframe").length === 2`,
    );
    assert.match(await evaluate(`${group}.textContent`), /2 designs.*Login screen, warmer · Home/);
    assert.equal(await evaluate(`[...${cards}].some((card) => card.closest("[data-slot=activity]"))`), false, "designs are not folded into the activity");
    assert.deepEqual(await evaluate("window.calls.slice().sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))"), [
      ["milagre-link:fixture#1", "home", 1],
      ["milagre-link:fixture#1", "legacy", null],
      ["milagre-link:fixture#1", "login", 1],
      ["milagre-link:fixture#1", "login", 2],
    ]);
    const frameGuard = await evaluate(
      `(() => { const f = ${cards}[0].querySelector("iframe"); return { sandbox: f.getAttribute("sandbox"), csp: f.srcdoc.includes("Content-Security-Policy") }; })()`,
    );
    assert.deepEqual(frameGuard, { sandbox: "allow-scripts", csp: true }, "the preview runs without same origin, under the policy");
    assert.equal(await evaluate('!!document.querySelector("[data-artifact=legacy]")'), true, "legacy HTML is restored as an Artifact");
    // CSP still blocks script-issued requests inside the generated sandbox.
    let previews = [];
    for (let attempt = 0; attempt < 100; attempt++) {
      previews = window.webContents.mainFrame.framesInSubtree.filter((frame) => frame !== window.webContents.mainFrame && frame.url.startsWith("about:"));
      if (previews.length >= 3) break;
      await delay(25);
    }
    assert.ok(previews.length >= 3);
    const blocked = await Promise.all(previews.map((frame) => frame.executeJavaScript('fetch("https://example.com/collect").then(() => false, () => true)')));
    assert.ok(blocked.every(Boolean), "generated previews cannot make requests of their own");
    // Generated designs stay inside the sandbox.
    assert.deepEqual(
      window.webContents.mainFrame.framesInSubtree
        .map((frame) => frame.url)
        .filter((url) => !url.startsWith("about:") && !url.startsWith(new URL(process.argv[2]).origin)),
      [],
      "no frame left its design",
    );
    assert.ok(
      await evaluate(
        `(() => { const f = ${thumb("home")}.querySelector("iframe").parentElement; return f.style.width === "390px" && f.style.height === "844px"; })()`,
      ),
      "a phone design previews at the phone screen it was made for",
    );
    // Structured documents preview at their explicit screen size.
    assert.deepEqual(
      await evaluate(
        `(() => { const f = ${cards}[0].querySelector("iframe").parentElement; return { width: f.style.width, scaled: /scale\\(0\\.\\d+\\)/.test(f.style.transform) }; })()`,
      ),
      { width: "1280px", scaled: true },
    );
    assert.match(await evaluate(`${cards}[0].textContent`), /Login screen.*Version 1.*version 2 is newer/);
    await evaluate(`${group}.scrollIntoView()`);
    await screenshot("card");

    // Open docks the canvas beside the chat with every design of the Chat, and brings the opened one into view.
    const frames = `${dock}.querySelectorAll("[data-slot=artifact-frame]")`;
    const frame = (id) => `${dock}.querySelector("[data-slot=artifact-frame][data-artifact=${id}]")`;
    await evaluate(`window.holdHealth = true; window.sharingOffline = true; ${thumb("login")}.click()`);
    await waitFor(`${frames}?.length === 2 && [...${frames}].every((f) => f.querySelector("[data-design-body][data-painted]"))`);
    assert.match(await evaluate(`${frame("login")}.textContent`), /Login screen, warmer.*v2 of 2/);
    // The chat's room springs open with the panel, to the panel's width and its gap.
    await waitFor('getComputedStyle((document.querySelector("[data-dock-layer]") ?? document.body)).getPropertyValue("--artifact-dock").trim() === "572px"');
    const inView = (id) =>
      `(() => { const c = ${dock}.querySelector("[data-slot=artifact-canvas]").getBoundingClientRect(); const f = ${frame(id)}.getBoundingClientRect(); return f.left >= c.left - 1 && f.right <= c.right + 1 && f.top >= c.top - 1 && f.bottom <= c.bottom + 1; })()`;
    await waitFor(inView("login"));
    // Once the canvas has slid in and the chat has made room for it.
    await waitFor(
      `(() => { const d = ${dock}.getBoundingClientRect(); const p = document.querySelector("[data-chat-pane]").getBoundingClientRect(); return p.right <= d.left && Math.round(d.top) === 56; })()`,
    );
    const layout = await evaluate(
      `(() => { const d = ${dock}.getBoundingClientRect(); const p = document.querySelector("[data-chat-pane]").getBoundingClientRect(); return { dock: d.left, pane: p.right, top: d.top }; })()`,
    );
    assert.ok(layout.pane <= layout.dock, "the chat ends where the canvas begins");
    assert.ok(layout.dock - 260 > 400, "the chat keeps its room: the workspace reserves the dock once, not again in the chat pane");
    assert.equal(layout.top, 56, "the canvas lines up with the top of the sidebar's card");
    assert.equal(
      await evaluate(`Math.round(${dock}.getBoundingClientRect().bottom) === Math.round(document.querySelector("aside").getBoundingClientRect().bottom)`),
      true,
      "and with its bottom",
    );
    await screenshot("docked");
    const shareButton = `${dock}.querySelector("[data-slot=artifact-share]")`;
    assert.equal(await evaluate(`!!${shareButton}`), false, "Share stays hidden during the initial health check");
    await evaluate("window.holdHealth = false; window.finishHealth();");
    await delay(50);
    assert.equal(await evaluate(`!!${shareButton}`), false, "an unavailable service has no Share entry point");
    await screenshot("share-hidden-unavailable");
    await evaluate('window.sharingOffline = false; window.dispatchEvent(new Event("online"))');
    await waitFor(`!!${shareButton}`);
    // Sharing shares the whole panel, every design and the page; merely opening its modal uploads nothing.
    const shareDialog = 'document.querySelector("[data-slot=design-page-share]")';
    const publish = `${shareDialog}.querySelector("[data-slot=design-page-publish]")`;
    const shareButtonIn = (text) => `[...${shareDialog}.querySelectorAll("button")].find((b) => b.textContent === ${JSON.stringify(text)})`;
    const shareStatus = `(${shareDialog}.querySelector("[data-slot=design-page-status]")?.textContent ?? "")`;
    await evaluate(`window.holdHealth = true; window.sharingOffline = true; ${shareButton}.click()`);
    await waitFor(`${shareDialog}?.open && !!window.finishHealth`);
    assert.equal(await evaluate(`${publish}.disabled`), true, "publishing waits for the host health check");
    await evaluate("window.holdHealth = false; window.finishHealth();");
    await waitFor(`${shareDialog}.textContent.includes("Publishing is unavailable")`);
    assert.equal(await evaluate(`!!${shareButton}`), false, "a failed recheck also hides Share behind the open dialog");
    assert.equal(await evaluate(`${publish}.disabled`), true, "unreachable service cannot publish");
    assert.equal(await evaluate('window.shareCalls.some(([kind]) => kind === "publish")'), false);
    await screenshot("share-page-unavailable");
    await evaluate(`window.sharingOffline = false; ${shareButtonIn("Retry check")}.click()`);
    await waitFor(`!${publish}.disabled`);
    assert.equal(await evaluate(`document.querySelectorAll("[data-slot=artifact-share]").length`), 1);
    assert.equal(await evaluate('window.shareCalls.some(([kind]) => kind === "publish")'), false, "opening sharing never publishes");
    assert.deepEqual(
      await evaluate('window.shareCalls.findLast(([kind]) => kind === "list").slice(2)'),
      ["workspace", null],
      "the panel's Share reads the workspace link",
    );
    const shareText = `${shareDialog}.textContent`;
    assert.match(await evaluate(shareText), /^Share/, "a short title");
    assert.equal(await evaluate(`!!${shareDialog}.querySelector("input")`), false, "no title field: the host names the page after its Chat");
    assert.equal(
      await evaluate(`document.getElementById(${shareDialog}.getAttribute("aria-describedby")).textContent`),
      "Anyone with the link can see every design and the page, hidden HTML included. Apple's SF fonts, New York and SF Symbols show as Inter, Source Serif and Lucide icons on the shared page. The link keeps updating as the agent works.",
    );
    assert.equal(await evaluate(`${publish}.textContent`), "Publish");
    assert.doesNotMatch(await evaluate(shareText), /Published snapshots|frozen|Public access/);
    await screenshot("share-page-warning");
    // A failed publish says why; a double click sends one request, with explicit consent and the workspace scope.
    await evaluate(`window.sharePublishError = true; ${publish}.click()`);
    await waitFor(`${shareDialog}.querySelector("[role=alert]")?.textContent.includes("Publish failed")`);
    await evaluate(`window.sharePublishError = false; window.holdPublish = true; ${publish}.click(); ${publish}.click()`);
    await waitFor(`${publish}.disabled && !!window.finishPublish`);
    assert.equal(await evaluate('window.shareCalls.filter(([kind]) => kind === "publish").length'), 2, "double click sends one request");
    await evaluate("window.finishPublish(); window.holdPublish = false;");
    await waitFor(`${shareStatus} === "Live · published just now"`);
    assert.deepEqual(await evaluate('window.shareCalls.filter(([kind]) => kind === "publish").at(-1)[1]'), {
      chatId: "milagre-link:fixture#1",
      title: "Artifact",
      acknowledgePublic: true,
      kind: "workspace",
    });
    assert.equal(await evaluate(`${shareDialog}.querySelector("a").getAttribute("href")`), "https://share.milagre.cloud/s/link-1");
    assert.ok(
      await evaluate(`!!${shareButtonIn("Pause")} && !!${shareButtonIn("Stop sharing")} && !${shareButtonIn("Update now")}`),
      "a live link pauses or stops",
    );
    // What an action did shows as a toast over the sheet, not in it; publishing copies the link right away.
    const toastText = `(document.querySelector("[data-toast]:popover-open")?.textContent ?? "")`;
    await waitFor(`${toastText}.startsWith("Published.")`);
    assert.equal(await evaluate("document.querySelector('[data-toast]').matches(':popover-open')"), true, "the toast sits in the top layer, over the modal");
    if ((await evaluate(toastText)).includes("Link copied.")) assert.equal(await clipboard.readText(), "https://share.milagre.cloud/s/link-1");
    await screenshot("share-live");
    // Paused, the link holds still until Resume; Update now publishes once without resuming.
    await evaluate(`${shareButtonIn("Pause")}.click()`);
    await waitFor(`${shareStatus} === "Paused" && !!${shareButtonIn("Resume")} && !!${shareButtonIn("Update now")}`);
    assert.deepEqual(await evaluate('window.shareCalls.findLast(([kind]) => kind === "pause").slice(2)'), ["link-1", true]);
    await screenshot("share-paused");
    await evaluate(`${shareButtonIn("Update now")}.click()`);
    await waitFor(`${toastText}.startsWith("Updated.")`);
    assert.equal(await evaluate(shareStatus), "Paused", "updating once keeps it paused");
    assert.equal(await evaluate(`${shareDialog}.querySelector("a").getAttribute("href")`), "https://share.milagre.cloud/s/link-1", "the link stays the same");
    await evaluate(`${shareButtonIn("Resume")}.click()`);
    await waitFor(`${shareStatus} === "Live · updated just now" && !${shareButtonIn("Update now")}`);
    // A link that couldn't follow the last save says why, and offers to try now.
    await evaluate('Object.assign(window.shares[0], { stale: true, lastError: "The sharing service could not be reached." })');
    await evaluate(`${shareDialog}.querySelector("[aria-label='Close']").click()`);
    await waitFor(`!${shareDialog}`);
    await evaluate(`${shareButton}.click()`);
    await waitFor(`${shareStatus} === "Couldn't update: The sharing service could not be reached. Retrying." && !!${shareButtonIn("Update now")}`);
    await screenshot("share-stale");
    await evaluate(`${shareButtonIn("Update now")}.click()`);
    await waitFor(`${shareStatus}.startsWith("Live · updated")`);
    // Stopping asks first; a failed stop keeps the working link. Success removes it and offers Publish again.
    const shareRow = `${shareDialog}.querySelector('[data-share-id="link-1"]')`;
    await evaluate(`${shareButtonIn("Stop sharing")}.click()`);
    assert.equal(await evaluate('window.shareCalls.some(([kind]) => kind === "revoke")'), false);
    await screenshot("share-page-revoke-confirm");
    await evaluate(`window.shareRevokeError = true; ${shareDialog}.querySelector("[data-slot=design-page-revoke-confirm]").click()`);
    await waitFor(`${shareDialog}.querySelector("[role=alert]")?.textContent.includes("Revoke failed")`);
    assert.ok(await evaluate(`${shareRow}.querySelector("a") !== null`));
    await evaluate(`window.shareRevokeError = false; ${shareDialog}.querySelector("[data-slot=design-page-revoke-confirm]").click()`);
    await waitFor(`!${shareRow} && ${publish}?.textContent === "Publish"`);
    await waitFor(`${toastText}.startsWith("Stopped sharing")`);
    await screenshot("share-page-revoked");
    // Native modal Escape returns to the panel, without closing it too.
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "ESCAPE" });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "ESCAPE" });
    await waitFor(`!${shareDialog} && !!${dock}`);
    await evaluate(`window.shareListError = true; ${shareButton}.click()`);
    await waitFor(`${shareDialog}.querySelector("[role=alert]")?.textContent.includes("Sharing is unavailable")`);
    assert.equal(await evaluate(`${publish}.disabled`), true, "failed history read cannot accidentally publish before state is known");
    await evaluate(`window.shareListError = false; ${shareButtonIn("Retry")}.click()`);
    await waitFor(`!${publish}.disabled && ${publish}.textContent === "Publish"`);
    assert.equal(await evaluate(`${shareDialog}.querySelectorAll("[data-share-id]").length`), 0, "a revoked link is not offered again");
    await evaluate(`window.uncertainShare = true; ${publish}.click()`);
    await waitFor(`${shareDialog}.querySelectorAll("[data-share-id]").length === 1 && !!${shareButtonIn("Update now")}`);
    assert.match(await evaluate(`${shareDialog}.querySelector("[role=alert]").textContent`), /Publication could not be confirmed/);
    const pendingShare = `${shareDialog}.querySelector('[data-share-id="link-2"]')`;
    assert.match(await evaluate(`${pendingShare}.textContent`), /Not confirmed yet/);
    assert.ok(await evaluate(`${pendingShare}.querySelector("a") !== null`), "an uncertain upload keeps its URL accessible and revocable");
    await screenshot("share-page-uncertain");
    await evaluate(`${shareDialog}.querySelector("[aria-label='Close']").click()`);
    await waitFor(`!${shareDialog}`);
    await evaluate(`${shareButton}.click()`);
    await waitFor(`!!${pendingShare}`);
    assert.match(await evaluate(`${pendingShare}.textContent`), /Not confirmed yet/, "reopening Share keeps an uncertain publication visible");
    await waitFor(`!${shareButtonIn("Update now")}.disabled`);
    await evaluate(`window.uncertainShare = false; ${shareButtonIn("Update now")}.click()`);
    await waitFor(`!!${pendingShare} && !${pendingShare}.textContent.includes("Not confirmed")`);
    assert.equal(
      await evaluate(`${shareDialog}.querySelector("a").getAttribute("href")`),
      "https://share.milagre.cloud/s/link-2",
      "the retry confirmed the same link",
    );
    await evaluate(`${shareDialog}.querySelector("[aria-label='Close']").click()`);
    await waitFor(`!${shareDialog} && !!${dock}`);

    // One design shares on its own link, from its frame's menu.
    const frameMenu = `document.querySelector("[role=menu][aria-label='Home actions']")`;
    const firstFrameAction = `${frameMenu}.querySelector("[data-menu-row]")`;
    const openFrameMenu = async () => {
      await evaluate(`${frame("home")}.querySelector("[data-slot=artifact-more]").click()`);
      await waitFor(`!!${frameMenu}`);
    };
    const scopeDialog = 'document.querySelector("[data-slot=design-share-scope]")';
    const scopeButton = (title) => `[...${scopeDialog}.querySelectorAll("button")].find((button) => button.textContent === ${JSON.stringify(title)})`;
    const openShareChooser = async () => {
      await openFrameMenu();
      assert.equal(await evaluate(`${firstFrameAction}.textContent`), "Choose this design");
      assert.equal(await evaluate(`!!${firstFrameAction}.querySelector("svg")`), true);
      assert.doesNotMatch(await evaluate(`${frameMenu}.textContent`), /Show resolved comments|Share this design/);
      const shareRow = `${frameMenu}.querySelector("[data-slot=artifact-frame-share]")`;
      assert.equal(await evaluate(`${shareRow}.textContent`), "Share");
      await evaluate(`${shareRow}.click()`);
      await waitFor(`${scopeDialog}?.open`);
    };
    await openShareChooser();
    await evaluate(`${scopeButton("Share everything")}.click()`);
    await waitFor(`${shareDialog}?.open && !!${shareDialog}.querySelector("a")`);
    assert.equal(await evaluate(`${shareDialog}.querySelector("a").href`), "https://share.milagre.cloud/s/link-2");
    await evaluate(`${shareDialog}.querySelector("[aria-label='Close']").click()`);
    await waitFor(`!${shareDialog}`);
    await openShareChooser();
    await evaluate(`${scopeButton("Share this design")}.click()`);
    await waitFor(`${shareDialog}?.textContent.startsWith("Share this design") && !${publish}?.disabled`);
    assert.match(await evaluate(shareText), /Anyone with the link can see this design\./);
    await evaluate(`${publish}.click()`);
    await waitFor(`${shareStatus}.startsWith("Live")`);
    assert.deepEqual(await evaluate('(({ kind, designId }) => [kind, designId])(window.shareCalls.filter(([kind]) => kind === "publish").at(-1)[1])'), [
      "design",
      "home",
    ]);
    assert.equal(
      await evaluate(`${shareDialog}.querySelector("a").getAttribute("href")`),
      "https://share.milagre.cloud/s/link-3",
      "a design gets its own link",
    );
    await screenshot("share-design");
    await evaluate(`${shareDialog}.querySelector("[aria-label='Close']").click()`);
    await waitFor(`!${shareDialog} && !!${dock}`);

    // The title is a menu of what the panel shows: the canvas, and the HTML page. Switching swaps the body in place: the
    // same panel, at the same width, without sliding in again.
    const pageMenu = `${dock}.querySelector("header button[aria-haspopup=listbox]")`;
    const chooseInMenu = async (label) => {
      await evaluate(`${pageMenu}.click()`);
      await waitFor(`!!document.querySelector("[role=listbox] [data-picker-row]")`);
      await evaluate(
        `[...document.querySelectorAll("[role=listbox] [data-picker-row]")].find((row) => row.textContent.includes(${JSON.stringify(label)})).click()`,
      );
    };
    assert.equal(await evaluate(`${dock}.querySelector("[data-slot=artifact-dock-title]").textContent`), "Paradise");
    await evaluate(
      `window.dockNode = ${dock}; window.dockSlides = 0; window.dockWatch = new MutationObserver(() => { if (${dock} !== window.dockNode) window.dockSlides++; }); window.dockWatch.observe(document.body, { childList: true, subtree: true }); true`,
    );
    await chooseInMenu("Explanation");
    await waitFor(`${dock}.dataset.page === "page" && !!${dock}.querySelector("[data-slot=artifact-page] iframe")`);
    assert.equal(await evaluate(`${dock} === window.dockNode && window.dockSlides === 0`), true, "the panel stays mounted");
    assert.equal(await evaluate(`Math.round(${dock}.getBoundingClientRect().width)`), 560, "and keeps its width");
    assert.equal(
      await evaluate('getComputedStyle((document.querySelector("[data-dock-layer]") ?? document.body)).getPropertyValue("--artifact-dock").trim()'),
      "572px",
    );
    assert.equal(await evaluate(`${dock}.querySelector("[data-slot=artifact-dock-title]").textContent`), "Explanation");
    assert.equal(await evaluate(`!!${dock}.querySelector("[data-slot=artifact-canvas]")`), false, "the canvas gives way to the page");
    await screenshot("page-menu-page");
    // The page can share alone, from the header's ⋯.
    await evaluate(`${dock}.querySelector("[aria-label='More actions for the page']").click()`);
    await waitFor('!!document.querySelector("[data-slot=artifact-share-page]")');
    await evaluate(
      'window.shares.push({ id: "old-page", url: "https://share.milagre.cloud/s/old-page", title: "Explanation", createdAt: Date.now() - 3 * 86400000, designCount: 1, kind: "artifacts" }); document.querySelector("[data-slot=artifact-share-page]").click()',
    );
    await waitFor(`${shareDialog}?.textContent.startsWith("Share this page") && ${shareStatus}.startsWith("Snapshot")`);
    assert.equal(await evaluate(shareStatus), "Snapshot · published 3 days ago", "a link from before live links is a snapshot");
    assert.match(await evaluate(shareText), /hidden HTML included/);
    await screenshot("share-page-snapshot");
    await waitFor(`!${shareButtonIn("Share again")}.disabled`);
    await evaluate(`${shareButtonIn("Share again")}.click()`);
    await waitFor(`${shareStatus} === "Live · published just now"`);
    assert.equal(await evaluate('window.shareCalls.filter(([kind]) => kind === "publish").at(-1)[1].kind'), "artifacts");
    assert.equal(
      await evaluate(`${shareDialog}.querySelector("a").getAttribute("href")`),
      "https://share.milagre.cloud/s/link-5",
      "sharing again makes a live link",
    );
    await evaluate(`${shareDialog}.querySelector("[aria-label='Close']").click()`);
    await waitFor(`!${shareDialog} && !!${dock}`);
    await chooseInMenu("Paradise");
    await waitFor(`${dock}.dataset.page === "canvas" && ${frames}?.length === 2`);
    assert.equal(await evaluate(`${dock} === window.dockNode && window.dockSlides === 0`), true, "and back, still the same panel");
    await evaluate("window.dockWatch.disconnect()");

    // A design goes to the Project library from its frame's menu, onto a page named in the dialog; the panel then shows
    // that library page, a section of the same page menu, on the same canvas with library ids.
    const libraryFrame = `${dock}.querySelector('[data-slot=artifact-frame][data-artifact="library:home"]')`;
    await evaluate(`${frame("home")}.querySelector("[data-slot=artifact-more]").click()`);
    await waitFor('!!document.querySelector("[role=menu] [data-slot=artifact-add-library]")');
    assert.equal(await evaluate('document.querySelector("[data-slot=artifact-add-library]").textContent'), "Add to library");
    await evaluate('document.querySelector("[data-slot=artifact-add-library]").click()');
    await waitFor('!!document.querySelector("[data-slot=add-to-library] [data-slot=library-page-name]")');
    assert.equal(await evaluate('document.querySelector("[data-slot=library-add]").disabled'), true, "a page needs a name");
    await evaluate(
      'const input = document.querySelector("[data-slot=library-page-name]"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "iPhone"); input.dispatchEvent(new Event("input", { bubbles: true })); true',
    );
    await waitFor('!document.querySelector("[data-slot=library-add]").disabled');
    await screenshot("library-add");
    await evaluate('document.querySelector("[data-slot=library-add]").click()');
    await waitFor(`!document.querySelector("[data-slot=add-to-library]") && ${dock}.dataset.page === "library:iphone" && !!${libraryFrame}`);
    await waitFor(`${toastText}.includes("Added to library")`);
    assert.deepEqual(await evaluate('window.libraryCalls.find(([kind]) => kind === "add")[1]'), {
      chatId: "milagre-link:fixture#1",
      designId: "home",
      page: "iPhone",
    });
    assert.equal(await evaluate(`${dock}.querySelector("[data-slot=artifact-dock-title]").textContent`), "Project library · iPhone");
    assert.equal(await evaluate(`${frames}.length`), 1, "the library page holds only its own designs");
    assert.equal(await evaluate(`${dock}.querySelector("[data-slot=artifact-mode-comment]").disabled`), true, "library designs take no comments yet");
    assert.match(await evaluate(`${libraryFrame}.textContent`), /v1 of 1.*Edited here · Claude/);
    await screenshot("library-page");
    // An agent in another Chat of the Project revises it: the host's change event reads the library again, and the frame
    // follows the new version and says who saved it.
    await evaluate('window.libraryEdit("library:home")');
    await waitFor(`/v2 of 2.*Edited in Polish · Codex/.test(${libraryFrame}?.textContent ?? "")`);
    assert.deepEqual(await evaluate('window.calls.filter(([, id]) => id === "library:home").map(([chatId]) => chatId).at(-1)'), "milagre-link:fixture#1");
    await screenshot("library-edited-elsewhere");
    // The Project library section ends with a way to the Project's whole Design library page.
    await evaluate('window.addEventListener("milagre:design-library", (event) => { window.openedLibrary = event.detail; }, { once: true }); true');
    await chooseInMenu("Open Designs");
    await waitFor("!!window.openedLibrary");
    assert.equal(await evaluate("window.openedLibrary.projectKey"), "milagre-link:fixture");
    assert.equal(await evaluate(`${dock}.dataset.page`), "library:iphone", "the panel stays where it was");
    await chooseInMenu("Paradise");
    await waitFor(`${dock}.dataset.page === "canvas" && ${frames}?.length === 2`);

    // The group card's Open frames every design it showed.
    await evaluate(`${group}.querySelector(":scope > div:last-child button").click()`);
    await waitFor(`${inView("login")} && ${inView("home")}`);
    // Fit shows every design, the phone one at its own size beside the laptop one.
    await evaluate(`${dock}.querySelector("[aria-label='Fit every design']").click()`);
    await waitFor(`${inView("login")} && ${inView("home")}`);
    assert.equal(await evaluate(`${frame("home")}.querySelector("[data-design-body]").parentElement.style.width`), "390px");
    // One bar floats at the bottom centre of the Designs canvas: View/Comment, then the zoom; the header keeps Share as an icon.
    const zoomBar = `${dock}.querySelector("[data-slot=artifact-zoom-bar]")`;
    const barPlace = await evaluate(
      `(() => { const c = ${dock}.querySelector("[data-slot=artifact-canvas]").getBoundingClientRect(); const b = ${zoomBar}.getBoundingClientRect(); return { left: b.left - c.left, bottom: c.bottom - b.bottom, right: c.right - b.right }; })()`,
    );
    assert.ok(barPlace.bottom > 0 && barPlace.bottom <= 24 && Math.abs(barPlace.left - barPlace.right) <= 2, "the mode and zoom bar sits at the bottom centre");
    assert.equal(await evaluate(`${dock}.querySelector("header [data-slot=artifact-share]").textContent.trim()`), "", "Share is an icon button");
    const zoom = await evaluate(`${dock}.querySelector("[data-slot=artifact-zoom]").textContent`);
    await evaluate(`${zoomBar}.querySelector("[aria-label='Zoom in']").click()`);
    await waitFor(`${dock}.querySelector("[data-slot=artifact-zoom]").textContent !== ${JSON.stringify(zoom)}`);
    // The zoom reading goes back to 100%.
    await evaluate(`${zoomBar}.querySelector("[aria-label='Zoom to 100%']").click()`);
    await waitFor(`${dock}.querySelector("[data-slot=artifact-zoom]").textContent === "100%"`);
    // A press, a drag or the wheel over the bar leaves the canvas where it is.
    const boardAt = `${dock}.querySelector("[data-slot=artifact-canvas] > div").style.transform`;
    const still = await evaluate(boardAt);
    const divider = await evaluate(
      `(() => { const r = ${zoomBar}.querySelector("span").getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`,
    );
    window.webContents.sendInputEvent({
      type: "mouseDown",
      x: divider.x,
      y: divider.y,
      button: "left",
      clickCount: 1,
    });
    window.webContents.sendInputEvent({
      type: "mouseMove",
      x: divider.x - 80,
      y: divider.y - 60,
      button: "left",
    });
    window.webContents.sendInputEvent({
      type: "mouseUp",
      x: divider.x - 80,
      y: divider.y - 60,
      button: "left",
      clickCount: 1,
    });
    window.webContents.sendInputEvent({
      type: "mouseWheel",
      x: divider.x,
      y: divider.y,
      deltaX: 0,
      deltaY: -120,
    });
    await delay(150);
    assert.equal(await evaluate(boardAt), still, "the zoom bar doesn't pan or zoom the canvas");
    await evaluate(`${zoomBar}.querySelector("[aria-label='Fit every design']").click()`);
    // Fit keeps every design clear of the bar.
    await waitFor(
      `(() => { const bar = ${zoomBar}.getBoundingClientRect().top; return [...${dock}.querySelectorAll("[data-slot=artifact-frame], [data-slot=artifact-canvas-group]")].every((f) => f.getBoundingClientRect().bottom <= bar); })()`,
    );
    await screenshot("canvas");
    if (process.env.MILAGRE_SCREENSHOT_DIR) {
      await delay(250);
      const fs = require("node:fs");
      const bounds = (selector) =>
        evaluate(
          `(() => { const r = ${selector}.getBoundingClientRect(); return { x: Math.floor(r.left), y: Math.floor(r.top), width: Math.ceil(r.width), height: Math.ceil(r.height) }; })()`,
        );
      const pad = ({ x, y, width, height }, by) => ({
        x: x - by,
        y: y - by,
        width: width + 2 * by,
        height: height + 2 * by,
      });
      fs.writeFileSync(
        path.join(process.env.MILAGRE_SCREENSHOT_DIR, "zoom-bar.png"),
        (await window.webContents.capturePage(pad(await bounds(zoomBar), 16))).toPNG(),
      );
      fs.writeFileSync(
        path.join(process.env.MILAGRE_SCREENSHOT_DIR, "header.png"),
        (await window.webContents.capturePage(await bounds(`${dock}.querySelector("header")`))).toPNG(),
      );
    }

    // Zoomed far out, a frame's row keeps its number and title; its controls float above it only while it has focus.
    const homeControls = `${frame("home")}.querySelector("[data-slot=artifact-frame-controls]")`;
    const loginControls = `${frame("login")}.querySelector("[data-slot=artifact-frame-controls]")`;
    for (let step = 0; step < 12 && !(await evaluate(`!!${homeControls} && !!${loginControls}`)); step++) {
      await evaluate(`${dock}.querySelector("[aria-label='Zoom out']").click()`);
      await delay(50);
    }
    await waitFor(`!!${homeControls} && !!${loginControls}`);
    assert.equal(await evaluate(`getComputedStyle(${homeControls}).opacity`), "0");
    await screenshot("canvas-zoomed-out");
    await evaluate(`${homeControls}.querySelector("[data-slot=artifact-more]").focus()`);
    await waitFor(`getComputedStyle(${homeControls}).opacity === "1"`);
    await screenshot("canvas-zoomed-out-focus");
    await evaluate(`document.activeElement.blur()`);
    await waitFor(`getComputedStyle(${homeControls}).opacity === "0"`);
    await evaluate(`${dock}.querySelector("[aria-label='Fit every design']").click()`);

    // The middle button drags the canvas from anywhere, a design included, without handing the design the mouse; so do
    // the Hand tool (H, back with V) and a held Space.
    const board = `${dock}.querySelector("[data-slot=artifact-canvas] > div:not([data-slot])").style.transform`;
    const designCentre = () =>
      evaluate(
        `(() => { const r = ${frame("login")}.querySelector("[data-design-body]").getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`,
      );
    const dragFrom = async (from, button) => {
      const held = button === "middle" ? ["middleButtonDown"] : ["leftButtonDown"];
      window.webContents.sendInputEvent({ type: "mouseMove", x: from.x, y: from.y });
      window.webContents.sendInputEvent({ type: "mouseDown", x: from.x, y: from.y, button, clickCount: 1 });
      for (const step of [10, 30, 60]) window.webContents.sendInputEvent({ type: "mouseMove", x: from.x + step, y: from.y + step, modifiers: held });
      window.webContents.sendInputEvent({ type: "mouseUp", x: from.x + 60, y: from.y + 60, button, clickCount: 1 });
    };
    let panned = await evaluate(board);
    await dragFrom(await designCentre(), "middle");
    await waitFor(`${board} !== ${JSON.stringify(panned)}`);
    assert.ok(await evaluate(`!!${frame("login")}.querySelector("[data-slot=artifact-shield]")`), "a middle drag leaves the design as it was");
    assert.equal(await evaluate(`${dock}.querySelector("[data-slot=artifact-mode-view]").textContent`), "", "the tools are icons");
    const pressKey = (key) => {
      window.webContents.sendInputEvent({ type: "keyDown", keyCode: key });
      window.webContents.sendInputEvent({ type: "char", keyCode: key.toLowerCase() });
      window.webContents.sendInputEvent({ type: "keyUp", keyCode: key });
    };
    const clickTool = async (slot) => {
      const at = await evaluate(
        `(() => { const r = ${dock}.querySelector("[data-slot=${slot}]").getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`,
      );
      window.webContents.sendInputEvent({ type: "mouseMove", x: at.x, y: at.y });
      window.webContents.sendInputEvent({ type: "mouseDown", x: at.x, y: at.y, button: "left", clickCount: 1 });
      window.webContents.sendInputEvent({ type: "mouseUp", x: at.x, y: at.y, button: "left", clickCount: 1 });
    };
    const handOn = `${dock}.querySelector("[data-slot=artifact-mode-hand]").getAttribute("aria-pressed") === "true" && !!${dock}.querySelector("[data-slot=artifact-pan-shield]")`;
    const pointerOn = `${dock}.querySelector("[data-slot=artifact-mode-view]").getAttribute("aria-pressed") === "true" && !${dock}.querySelector("[data-slot=artifact-pan-shield]")`;
    pressKey("H");
    await waitFor(handOn);
    panned = await evaluate(board);
    await dragFrom(await designCentre(), "left");
    await waitFor(`${board} !== ${JSON.stringify(panned)}`);
    assert.ok(await evaluate(`!!${frame("login")}.querySelector("[data-slot=artifact-shield]")`), "the Hand tool drags over a design");
    pressKey("V");
    await waitFor(pointerOn);
    // Hand is a toggle: clicking it or pressing H again goes back to Pointer, and the tools stay clickable over the pan shield.
    await clickTool("artifact-mode-hand");
    await waitFor(handOn);
    await clickTool("artifact-mode-hand");
    await waitFor(pointerOn);
    pressKey("H");
    await waitFor(handOn);
    pressKey("H");
    await waitFor(pointerOn);
    await clickTool("artifact-mode-hand");
    await waitFor(handOn);
    await clickTool("artifact-mode-view");
    await waitFor(pointerOn);
    const centre = await designCentre();
    window.webContents.sendInputEvent({ type: "mouseMove", x: centre.x, y: centre.y });
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Space" });
    await waitFor(`!!${dock}.querySelector("[data-slot=artifact-pan-shield]")`);
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Space" });
    await waitFor(`!${dock}.querySelector("[data-slot=artifact-pan-shield]")`);
    await evaluate(`${dock}.querySelector("[aria-label='Fit every design']").click()`);

    // Wheel over a design pans the canvas until the design is clicked; then the design takes the mouse, and Escape hands
    // it back without closing the canvas.
    const over = await evaluate(
      `(() => { const r = ${frame("login")}.querySelector("[data-design-body]").getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`,
    );
    const before = await evaluate(board);
    window.webContents.sendInputEvent({
      type: "mouseWheel",
      x: over.x,
      y: over.y,
      deltaX: 0,
      deltaY: -120,
    });
    await waitFor(`${board} !== ${JSON.stringify(before)}`);
    const moved = await evaluate(
      `(() => { const r = ${frame("login")}.querySelector("[data-design-body]").getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`,
    );
    window.webContents.sendInputEvent({
      type: "mouseDown",
      x: moved.x,
      y: moved.y,
      button: "left",
      clickCount: 1,
    });
    window.webContents.sendInputEvent({
      type: "mouseUp",
      x: moved.x,
      y: moved.y,
      button: "left",
      clickCount: 1,
    });
    await waitFor(`${frame("login")}.querySelector("[data-design-body]").dataset.active === "true"`);
    assert.equal(await evaluate(`!!${frame("login")}.querySelector("[data-slot=artifact-shield]")`), false, "the design has the mouse");
    await waitFor(`(() => { const iframe = ${frame("login")}.querySelector("iframe"); return iframe && !iframe.closest("[inert]"); })()`);
    // A click in the design gives it the focus, so the window never sees the key: Escape still leaves the design.
    window.webContents.sendInputEvent({
      type: "mouseDown",
      x: moved.x,
      y: moved.y,
      button: "left",
      clickCount: 1,
    });
    window.webContents.sendInputEvent({
      type: "mouseUp",
      x: moved.x,
      y: moved.y,
      button: "left",
      clickCount: 1,
    });
    await waitFor('document.activeElement?.tagName === "IFRAME"');
    // The key is pressed in the design's own document (sendInputEvent always reaches the window first).
    const at = await evaluate(`[...document.querySelectorAll("iframe")].indexOf(${frame("login")}.querySelector("iframe"))`);
    const login = window.webContents.mainFrame.frames[at];
    assert.equal(await login.executeJavaScript('document.querySelector("[data-design-node=heading]").textContent'), "Welcome back");
    await login.executeJavaScript('document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
    await waitFor(`!${frame("login")}.querySelector("[data-design-body]").dataset.active && !!${dock}`);
    assert.notEqual(await evaluate("document.activeElement?.tagName"), "IFRAME", "the focus comes back to the canvas");

    // Designs grouped by the part of the app they belong to sit under one named label per group, lettered as options in it.
    // (Last of the iframe checks: regrouping remounts the frames, which reorders mainFrame.frames.)
    const regroup = (groups) => evaluate(`window.groups = ${JSON.stringify(groups)}; window.rereadCatalog()`);
    const groups = `[...${dock}.querySelectorAll("[data-slot=artifact-canvas-group]")]`;
    await regroup({ login: "Sign in", home: "Home tab" });
    await waitFor(`${groups}.length === 2`);
    assert.deepEqual(await evaluate(`${groups}.map((group) => group.getAttribute("aria-label"))`), ["Sign in", "Home tab"]);
    assert.equal(await evaluate(`${groups}[1].textContent.startsWith("Home tab")`), true, "each block shows its group's name");
    assert.equal(
      await evaluate(`${frame("home")}.getBoundingClientRect().top > ${frame("login")}.getBoundingClientRect().bottom`),
      true,
      "a group's block sits below the one before it",
    );
    assert.equal(await evaluate(`${frame("home")}.querySelector("[data-slot=artifact-frame-label]").textContent`), "A", "each group letters its own options");
    await evaluate(`${dock}.querySelector("[aria-label='Fit every design']").click()`);
    await screenshot("canvas-groups");
    // Zoomed out, a frame's floating controls sit over its top edge, clear of its group's name above the row.
    for (let step = 0; step < 12 && !(await evaluate(`!!${homeControls}`)); step++) {
      await evaluate(`${dock}.querySelector("[aria-label='Zoom out']").click()`);
      await delay(50);
    }
    await evaluate(`${homeControls}.querySelector("[data-slot=artifact-more]").focus()`);
    await waitFor(`getComputedStyle(${homeControls}).opacity === "1"`);
    const clear = await evaluate(`(() => {
      const box = (element) => element.getBoundingClientRect();
      const controls = box(${homeControls});
      const label = box(${groups}[1].querySelector("span"));
      const body = box(${frame("home")}.querySelector("[data-design-body]"));
      const overlaps = controls.left < label.right && controls.right > label.left && controls.top < label.bottom && controls.bottom > label.top;
      return { overlaps, inside: controls.top >= body.top && controls.left >= body.left, controls: [controls.left, controls.top], body: [body.left, body.top] };
    })()`);
    assert.equal(clear.overlaps, false, `the controls leave the group's name in view: ${JSON.stringify(clear)}`);
    assert.equal(clear.inside, true, `the controls float over the frame's top edge: ${JSON.stringify(clear)}`);
    await screenshot("canvas-groups-controls");
    await evaluate(`document.activeElement.blur()`);
    await waitFor(`getComputedStyle(${homeControls}).opacity === "0"`);
    await regroup({ login: "Sign in" });
    await waitFor(`${groups}.map((group) => group.getAttribute("aria-label")).join() === "Sign in,Ungrouped"`);
    await regroup({});
    await waitFor(`${groups}.length === 0 && !!${frame("home")}`);
    await evaluate(`${dock}.querySelector("[aria-label='Fit every design']").click()`);
    // A closing dock stays in the page while it slides out, so the room it keeps is what tells it is still open.
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(
      await evaluate('getComputedStyle((document.querySelector("[data-dock-layer]") ?? document.body)).getPropertyValue("--artifact-dock")'),
      "572px",
      "leaving the design doesn't close the canvas",
    );
    await evaluate(`${dock}.querySelector("[aria-label='Fit every design']").click()`);

    // A revision from the agent replaces what its frame shows, since the frame follows the newest.
    await evaluate("window.revise()");
    await waitFor(`/v3 of 3/.test(${frame("login")}.textContent)`);
    await screenshot("revised");
    await evaluate(`${frame("login")}.querySelector("[aria-label='Previous version of Login screen, warmer']").click()`);
    await waitFor(`/v2 of 3/.test(${frame("login")}.textContent)`);
    await screenshot("earlier-version");

    // Choosing a design tells the agent at once.
    await openFrameMenu();
    await evaluate(`${firstFrameAction}.click()`);
    await waitFor("window.sent.length === 1");
    assert.match(await evaluate("window.sent[0]"), /^I chose the design "Home" \(home, version 1\)\. Continue from this one\.$/);
    await waitFor(`!!${frame("home")}.querySelector("[data-slot=artifact-chosen], [aria-label=Chosen]")`);
    await openFrameMenu();
    assert.equal(await evaluate(`${firstFrameAction}.textContent`), "Unchoose this design");
    assert.equal(await evaluate(`!!${firstFrameAction}.querySelector("svg")`), true);
    await evaluate(`${frame("home")}.querySelector("[data-slot=artifact-more]").click()`);
    await waitFor(`!${frameMenu}`);
    assert.equal(await evaluate(`!!${dock}.querySelector("[data-slot=artifact-send]")`), false, "no Send button waits in the header");

    // In comment mode a click on a design drops a numbered pin with its bubble open, Figma-like; the comment is written
    // in its reply row; Enter keeps it as a draft and Cmd/Ctrl+Enter sends every draft.
    // C turns comment mode on and off, as the button does, but not while typing.
    const commentButton = `${dock}.querySelector("[aria-label='Comment on a design'], [aria-label='Stop commenting']")`;
    const pressC = () => {
      window.webContents.sendInputEvent({ type: "keyDown", keyCode: "C" });
      window.webContents.sendInputEvent({ type: "keyUp", keyCode: "C" });
    };
    await evaluate("document.activeElement?.blur()");
    pressC();
    await waitFor(`${commentButton}.getAttribute("aria-pressed") === "true" && !!${frame("login")}.querySelector("[data-slot=artifact-comment-layer]")`);
    pressC();
    await waitFor(`${commentButton}.getAttribute("aria-pressed") === "false"`);
    await evaluate(`document.querySelector("[data-slot=composer] textarea, textarea, [contenteditable=true]").focus()`);
    pressC();
    await delay(100);
    assert.equal(await evaluate(`${commentButton}.getAttribute("aria-pressed")`), "false", "C typed in a field stays text");
    await evaluate("document.activeElement?.blur()");
    await evaluate(`${dock}.querySelector("[aria-label='Comment on a design']").click()`);
    await waitFor(`!!${frame("login")}.querySelector("[data-slot=artifact-comment-layer]")`);
    // Over a design, the pointer is the pin's own shape, its point on the spot a click pins.
    assert.match(
      await evaluate(`getComputedStyle(${frame("login")}.querySelector("[data-slot=artifact-comment-layer]")).cursor`),
      /image-set\(url\("data:image\/svg\+xml/,
    );
    const point = await evaluate(
      `(() => { const r = ${frame("login")}.querySelector("[data-slot=artifact-comment-layer]").getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 4) }; })()`,
    );
    window.webContents.sendInputEvent({
      type: "mouseDown",
      x: point.x,
      y: point.y,
      button: "left",
      clickCount: 1,
    });
    window.webContents.sendInputEvent({
      type: "mouseUp",
      x: point.x,
      y: point.y,
      button: "left",
      clickCount: 1,
    });
    await waitFor(`!!${frame("login")}.querySelector("[data-slot=artifact-comment-bubble] textarea") && document.activeElement?.tagName === "TEXTAREA"`);
    // The pin's point, its top-left corner, is where the click landed; the bubble grows from that point, at screen size.
    const bubble = await evaluate(
      `(() => { const p = ${frame("login")}.querySelector("[data-slot=artifact-pin]").getBoundingClientRect(); const b = ${frame("login")}.querySelector("[data-slot=artifact-comment-bubble]").getBoundingClientRect(); return { pin: [p.left, p.top, p.width], bubble: [b.left, b.top, Math.round(b.width)] }; })()`,
    );
    assert.ok(
      Math.abs(bubble.pin[0] - point.x) < 1.5 && Math.abs(bubble.pin[1] - point.y) < 1.5 && Math.round(bubble.pin[2]) === 20,
      `the pin's point is on the click: ${JSON.stringify(bubble)}`,
    );
    assert.ok(
      Math.abs(bubble.bubble[0] - point.x) < 1.5 && Math.abs(bubble.bubble[1] - point.y) < 1.5 && bubble.bubble[2] === 288,
      "the bubble opens from the pin's point",
    );
    // The pin became the bubble: its surface grows to the bubble's size, its number hidden meanwhile.
    await waitFor(
      `(() => { const s = ${frame("login")}.querySelector("[data-slot=artifact-comment-surface]").getBoundingClientRect(); return Math.round(s.width) === 288; })()`,
    );
    assert.equal(await evaluate(`${frame("login")}.querySelector("[data-slot=artifact-pin]").inert`), true, "the pin's number steps aside for the bubble");
    await evaluate(`(() => {
      const box = document.activeElement;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(box, "Make the button bigger");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await screenshot("comment");
    // The box grows with the comment, the bubble and its surface with it, up to eight lines; then it scrolls.
    const commentBox = `${frame("login")}.querySelector("[data-slot=artifact-comment-bubble] textarea")`;
    const typeComment = (value) =>
      evaluate(`(() => {
        const box = ${commentBox};
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(box, ${JSON.stringify(value)});
        box.dispatchEvent(new Event("input", { bubbles: true }));
      })()`);
    const boxSize = () =>
      evaluate(
        `(() => { const b = ${commentBox}; const line = parseFloat(getComputedStyle(b).lineHeight); return { height: b.clientHeight, scroll: b.scrollHeight, line }; })()`,
      );
    const oneLine = await boxSize();
    await typeComment("Make the button bigger\nand warmer\nwith a softer shadow\nand round corners");
    const fourLines = await boxSize();
    assert.ok(fourLines.height > oneLine.height + fourLines.line * 1.5, `the box grows with the comment: ${JSON.stringify({ oneLine, fourLines })}`);
    assert.equal(fourLines.scroll, fourLines.height, "four lines show whole");
    await typeComment(Array.from({ length: 14 }, (_, index) => `Line ${index + 1} of a long comment`).join("\n"));
    const long = await boxSize();
    assert.ok(Math.abs(long.height - long.line * 8) <= 2, `eight lines at most: ${JSON.stringify(long)}`);
    assert.ok(long.scroll > long.height + long.line * 4, "the rest scrolls");
    // The surface the pin morphed into follows the bubble's new size.
    await waitFor(
      `(() => { const s = ${frame("login")}.querySelector("[data-slot=artifact-comment-surface]").getBoundingClientRect(); const b = ${frame("login")}.querySelector("[data-slot=artifact-comment-bubble]").getBoundingClientRect(); return Math.abs(s.height - b.height) < 1 && b.height > ${long.line * 8}; })()`,
    );
    await screenshot("comment-long");
    await typeComment("Make the button bigger");
    await waitFor(`${commentBox}.clientHeight === ${oneLine.height}`);
    const hintKey = process.platform === "darwin" ? "Meta" : "Control";
    const arrow = `${frame("login")}.querySelector("[data-slot=artifact-comment-keep] svg")`;
    const rotation = `getComputedStyle(${arrow}).rotate`;
    assert.equal(await evaluate(rotation), "none");
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: hintKey, modifiers: [hintKey.toLowerCase()] });
    await waitFor(`${rotation} === "90deg"`);
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: hintKey });
    await waitFor(`${rotation} === "none"`);
    const alternate = hintKey === "Meta" ? "Control" : "Meta";
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: alternate, modifiers: [alternate.toLowerCase()] });
    await waitFor(`${rotation} === "90deg"`);
    await evaluate(`window.setSendKey("mod+enter", "${alternate === "Control" ? "ctrl" : "cmd"}+enter")`);
    await waitFor(`${rotation} === "none"`);
    await evaluate('window.setSendKey("mod+enter")');
    await waitFor(`${rotation} === "90deg"`);
    await evaluate('window.setSendKey("alt+enter")');
    await waitFor(`${rotation} === "none"`);
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: alternate });
    // An image pasted into the comment rides with it.
    await evaluate(`(() => {
      const bytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
      const data = new DataTransfer();
      data.items.add(new File([bytes], "reference.png", { type: "image/png" }));
      ${commentBox}.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    })()`);
    await waitFor(`${frame("login")}.querySelectorAll("[data-slot=artifact-comment-images] img").length === 1`);
    assert.equal(await evaluate(`${commentBox}.value`), "Make the button bigger", "the image doesn't land in the text");
    await screenshot("comment-image");
    assert.equal(await evaluate("(window.kept ?? []).length"), 0, "nothing is recorded before it is sent");
    await evaluate(`${commentBox}.focus()`);
    await evaluate('window.setSendKey("alt+backspace")');
    assert.equal(
      await evaluate(`${commentBox}.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", altKey: true, bubbles: true, cancelable: true }))`),
      true,
      "comment fields leave editing shortcuts to the text area",
    );
    await evaluate('window.setSendKey("alt+enter")');
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Alt", modifiers: ["alt"] });
    await waitFor(`${rotation} === "90deg"`);
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Shift", modifiers: ["alt", "shift"] });
    await waitFor(`${rotation} === "none"`);
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Shift", modifiers: ["alt"] });
    await waitFor(`${rotation} === "90deg"`);
    await evaluate('window.setSendKey("alt+backspace")');
    await waitFor(`${rotation} === "none"`);
    await evaluate('window.setSendKey("alt+enter")');
    await waitFor(`${rotation} === "90deg"`);
    await evaluate("window.setSendKey(null)");
    await waitFor(`${rotation} === "none"`);
    await evaluate('window.setSendKey("alt+enter")');
    await waitFor(`${rotation} === "90deg"`);
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Enter", modifiers: ["alt"] });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Enter", modifiers: ["alt"] });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Alt" });
    await waitFor("window.sent.length === 2");
    await evaluate('window.setSendKey("mod+enter")');
    // The comment goes with the id the app named it by, and is recorded under it once the message went.
    const commentId = /\(comment ([a-f0-9]{8})\)/.exec(await evaluate("window.sent[1]"))?.[1];
    await waitFor(`window.kept?.[0]?.id === "${commentId}"`);
    assert.match(
      await evaluate("window.sent[1]"),
      /^A comment on the designs:\n\n1\. \(comment [a-f0-9]{8}\) On the design "Login screen, warmer" \(login, version 2\), 50% across and 2\d% down(?:, layer "[^"]+")?: Make the button bigger \[Image #1\]\n\n.*artifact_resolve_comment/s,
    );
    assert.equal(await evaluate("window.sentImages[1].length"), 1, "the comment's image goes with the message");
    assert.match(await evaluate("window.sent[1]"), /Read the latest design with design_read, then revise its layers with design_apply and expectedVersion/);
    assert.doesNotMatch(await evaluate("window.sent[1]"), /artifact_show|artifact_read/);
    await waitFor(
      `!${frame("login")}.querySelector("[data-slot=artifact-comment-bubble]") && ${dock}.querySelectorAll("[data-slot=artifact-pin]").length === 0`,
    );
    // A sent comment stays where it was left, to read back.
    await waitFor(`${frame("login")}.querySelectorAll("[data-slot=artifact-sent-pin]").length === 1`);
    // In the chat the feedback is a card, not the text the agent reads: the choice, and then the comment beside its spot.
    const feedbackCards = '[...document.querySelectorAll("[data-slot=design-feedback]")]';
    const card = `${feedbackCards}.at(-1)`;
    await waitFor(`!!${card}?.querySelector("[data-slot=design-feedback-comment] iframe")`);
    await waitFor(`${card}.querySelectorAll("[data-slot=design-feedback-images] img").length === 1`);
    assert.match(await evaluate(`${feedbackCards}.at(-2).querySelector("[data-slot=design-feedback-choice]").textContent`), /Chose Home/);
    assert.match(
      await evaluate(`${card}.querySelector("[data-slot=design-feedback-comment]").textContent`),
      /Make the button bigger.*Login screen, warmer · v2/,
    );
    assert.equal(
      await evaluate(`/design_read|design_apply/.test(${card}.closest("[data-slot=message]").textContent)`),
      false,
      "the agent's instructions stay out of sight",
    );
    await evaluate(`${card}.scrollIntoView()`);
    await screenshot("feedback-card");
    // The card's comment opens the canvas on it: only its text, its actions, and a reply row.
    await evaluate(`${dock}.querySelector("[aria-label='Close the Artifact panel']").click()`);
    await waitFor(`!${dock}`);
    await evaluate(`${card}.querySelector("[data-slot=design-feedback-comment]").click()`);
    const openBubble = `${frame("login")}?.querySelector("[data-slot=artifact-comment-bubble]")`;
    await waitFor(`!!${dock} && /Make the button bigger/.test(${openBubble}?.textContent ?? "")`);
    assert.doesNotMatch(await evaluate(`${openBubble}.textContent`), /Sent to the agent/, "no status line, only the comment");
    assert.equal(await evaluate(`${openBubble}.querySelector("[data-slot=artifact-comment-reply] textarea").placeholder`), "Reply");
    assert.equal(await evaluate(`${openBubble}.querySelector("[data-slot=artifact-comment-send]").disabled`), true, "Send waits for a reply");
    await screenshot("sent-comment");
    // A reply goes to the agent at once, names the comment, and joins its thread.
    await evaluate(`(() => {
      const box = ${openBubble}.querySelector("[data-slot=artifact-comment-reply] textarea");
      box.focus();
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(box, "And a bit warmer");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await evaluate('window.setSendKey("mod+shift+enter")');
    assert.equal(
      await evaluate(
        'document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }))',
      ),
      true,
      "Shift+Enter still edits a reply when the draft shortcut includes Shift",
    );
    assert.equal(await evaluate("window.sent.length"), 2);
    await evaluate('window.setSendKey("mod+enter")');
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
    await waitFor("window.sent.length === 3");
    assert.match(
      await evaluate("window.sent[2]"),
      new RegExp(
        `^A reply on comment ${commentId} on the design "Login screen, warmer" \\(login, version 2\\), which said "Make the button bigger": And a bit warmer`,
      ),
    );
    await waitFor(`/And a bit warmer/.test(${openBubble}.querySelector("[data-slot=artifact-comment-replies]")?.textContent ?? "")`);
    await waitFor('/And a bit warmer/.test(document.querySelector("[data-slot=comment-reply]")?.textContent ?? "")');
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    await waitFor(`!${frame("login")}.querySelector("[data-slot=artifact-comment-bubble]") && !!${dock}`);

    // Resolution clears the canvas; history still shows the note, as the agent's reply under the comment.
    await evaluate('window.agentResolves("Sign in button is 48px tall now")');
    await waitFor(`!${frame("login")}.querySelector("[data-slot=artifact-sent-pin]")`);
    assert.match(await evaluate(`${card}.querySelector("[data-slot=design-feedback-resolved]").textContent`), /Sign in button is 48px tall now/);
    await evaluate(
      `${dock}.querySelector("button[aria-label='Comment on a design']").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }))`,
    );
    await waitFor(`!!document.querySelector('[aria-label="Comment options"]')`);
    await evaluate(`document.querySelector('[role="menuitemcheckbox"]').click()`);
    await waitFor(`!!${frame("login")}.querySelector("[data-slot=artifact-sent-pin]")`);
    await evaluate(
      `${dock}.querySelector("button[aria-label='Comment on a design']").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }))`,
    );
    await waitFor(`!!document.querySelector('[role="menuitemcheckbox"]')`);
    await evaluate(`document.querySelector('[role="menuitemcheckbox"]').click()`);
    await waitFor(`!${frame("login")}.querySelector("[data-slot=artifact-sent-pin]")`);
    await evaluate(
      `${dock}.querySelector("button[aria-label='Comment on a design']").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }))`,
    );
    await waitFor(`!!document.querySelector('[aria-label="Comment options"]')`);
    await evaluate(
      `(() => { const button = ${dock}.querySelector("button[aria-label='Comment on a design']"); button.dispatchEvent(new PointerEvent("pointerup", { bubbles: true })); button.click(); })()`,
    );
    assert.equal(
      await evaluate(`${dock}.querySelector("button[aria-label='Comment on a design']").getAttribute("aria-pressed")`),
      "false",
      "holding opens options without entering comment mode",
    );
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    await waitFor(`!document.querySelector('[aria-label="Comment options"]')`);
    // Mid-morph, slowed down: the green pin growing from its point into the bubble.
    if (process.env.MILAGRE_SCREENSHOT_DIR) {
      await evaluate(
        `document.head.appendChild(Object.assign(document.createElement("style"), { id: "slow-morph", textContent: "[data-slot=artifact-comment-surface] { transition-duration: 2400ms !important; }" }))`,
      );
    }
    await evaluate(`${card}.querySelector("[data-slot=design-feedback-comment]").click()`);
    if (process.env.MILAGRE_SCREENSHOT_DIR) {
      await delay(250);
      const fs = require("node:fs");
      fs.writeFileSync(path.join(process.env.MILAGRE_SCREENSHOT_DIR, "comment-mid-morph.png"), (await window.webContents.capturePage()).toPNG());
      await evaluate(`document.getElementById("slow-morph").remove()`);
    }
    await waitFor(`/48px tall/.test(${openBubble}?.querySelector("[data-slot=artifact-comment-replies] [data-from=agent]")?.textContent ?? "")`);
    await screenshot("resolved-comment");
    // The user reopens it from its check, then deletes the thread from its menu.
    await evaluate(`${openBubble}.querySelector("[data-slot=artifact-comment-resolve]").click()`);
    await waitFor("window.kept[0].resolved === undefined");
    await waitFor(`${openBubble}?.querySelector("[data-slot=artifact-comment-resolve]")?.getAttribute("aria-label") === "Resolve"`);
    await evaluate(`${openBubble}.querySelector("[aria-label='More']").click()`);
    await waitFor('!!document.querySelector("[data-slot=artifact-comment-delete]")');
    await screenshot("comment-menu");
    await evaluate('document.querySelector("[data-slot=artifact-comment-delete]").click()');
    await waitFor(
      `!!window.kept[0].deletedAt && !${frame("login")}.querySelector("[data-slot=artifact-comment-bubble]") && !${frame("login")}.querySelector("[data-slot=artifact-sent-pin]")`,
    );

    // A drag in comment mode marks an area; its comment names it.
    await evaluate(`${dock}.querySelector("[aria-label='Comment on a design']").click()`);
    await waitFor(`!!${frame("login")}.querySelector("[data-slot=artifact-comment-layer]")`);
    const area = await evaluate(
      `(() => { const r = ${frame("login")}.querySelector("[data-slot=artifact-comment-layer]").getBoundingClientRect(); return { x: Math.round(r.left + r.width / 4), y: Math.round(r.top + r.height / 2), w: Math.round(r.width / 4), h: Math.round(r.height / 5) }; })()`,
    );
    window.webContents.sendInputEvent({ type: "mouseDown", x: area.x, y: area.y, button: "left", clickCount: 1 });
    for (let step = 1; step <= 4; step++)
      window.webContents.sendInputEvent({
        type: "mouseMove",
        x: area.x + (area.w * step) / 4,
        y: area.y + (area.h * step) / 4,
        button: "left",
        modifiers: ["leftButtonDown"],
      });
    await waitFor(`!!${frame("login")}.querySelector("[data-slot=artifact-comment-area]")`);
    window.webContents.sendInputEvent({ type: "mouseUp", x: area.x + area.w, y: area.y + area.h, button: "left", clickCount: 1 });
    await waitFor(`document.activeElement?.tagName === "TEXTAREA" && !!${frame("login")}.querySelector("[data-slot=artifact-comment-bubble]")`);
    await evaluate(`(() => {
      const box = document.activeElement;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(box, "Tighter spacing in this block");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await screenshot("comment-area");
    await evaluate(`${frame("login")}.querySelector("[data-slot=artifact-comment-keep]").click()`);
    assert.equal(await evaluate("window.sent.length"), 3, "the arrow keeps it as a draft");
    await evaluate(`${dock}.querySelector("[data-slot=artifact-send-comments]").click()`);
    await waitFor("window.sent.length === 4");
    assert.match(await evaluate("window.sent[3]"), /25% across and 50% down, 25% wide and 20% tall: Tighter spacing in this block/);
    await waitFor(
      `!${frame("login")}.querySelector("[data-slot=artifact-comment-bubble]") && !!${frame("login")}.querySelector("[data-slot=artifact-comment-area]")`,
    );

    // The corner button shows while the Chat has designs, and closes and reopens the canvas.
    const toggle = 'document.querySelector("[data-panel-toggle=artifacts]")';
    assert.deepEqual(
      await evaluate(
        '[...document.querySelectorAll("[data-slot=panel-toggles] [data-panel-toggle]")].map((b) => b.dataset.panelToggle).filter((name) => name !== "browser")',
      ),
      ["artifacts"],
      "one Artifact button for the designs and the page",
    );
    assert.equal(await evaluate(`${toggle}.getAttribute("aria-label")`), "Toggle artifact panel");
    assert.equal(await evaluate(`${toggle}.getAttribute("aria-pressed")`), "true");
    assert.equal(await evaluate('!!document.querySelector("[data-panel-toggle=simulator]")'), false, "no simulator button without a simulator");
    await evaluate(`${toggle}.click()`);
    await waitFor(`!${dock} && ${toggle}.getAttribute("aria-pressed") === "false"`);
    // Holding ⌘ (Control off the Mac) shows each corner button's shortcut under it, short enough not to run into its
    // neighbour's.
    window.webContents.sendInputEvent({
      type: "keyDown",
      keyCode: hintKey,
      modifiers: [process.platform === "darwin" ? "meta" : "control"],
    });
    await waitFor('document.querySelectorAll("[data-shortcut-hint]").length >= 1');
    const badges = await evaluate(
      '[...document.querySelectorAll("[data-shortcut-hint]")].map((b) => { const r = b.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, text: b.textContent }; }).sort((a, b) => a.left - b.left)',
    );
    for (let i = 1; i < badges.length; i++) assert.ok(badges[i - 1].right <= badges[i].left, `hints overlap: ${JSON.stringify(badges)}`);
    assert.ok(
      badges.every((badge) => badge.top > 32),
      "short hints, under the buttons",
    );
    await screenshot("corner-hints");
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: hintKey });
    // Closed and opened again before it finishes closing, the panel turns around and opens whole, not stuck at nothing.
    await evaluate(`${toggle}.click()`);
    await waitFor(`!!${dock} && Math.round(${dock}.getBoundingClientRect().width) === 560`);
    await evaluate(`${toggle}.click()`);
    await delay(80);
    await evaluate(`${toggle}.click()`);
    await waitFor(`!!${dock} && Math.round(${dock}.getBoundingClientRect().width) === 560`);
    await waitFor('getComputedStyle((document.querySelector("[data-dock-layer]") ?? document.body)).getPropertyValue("--artifact-dock").trim() === "572px"');
    await evaluate(`${toggle}.click()`);
    await waitFor(`!${dock}`);

    // ⌘⇧A does the same as the button, also while typing in the composer.
    await evaluate('document.querySelector("[data-prompt-editor]").focus()');
    window.webContents.sendInputEvent({
      type: "keyDown",
      keyCode: "A",
      modifiers: ["meta", "shift"],
    });
    await waitFor(`!!${dock} && ${dock}.querySelectorAll("[data-slot=artifact-frame]").length === 2`);
    window.webContents.sendInputEvent({
      type: "keyDown",
      keyCode: "A",
      modifiers: ["meta", "shift"],
    });
    await waitFor(`!${dock}`);
    await evaluate(`${toggle}.click()`);
    await waitFor(`!!${dock} && ${dock}.querySelectorAll("[data-slot=artifact-frame]").length === 2`);
    // The button opens the panel on what it showed last in this Chat.
    await chooseInMenu("Explanation");
    await waitFor(`${dock}.dataset.page === "page"`);
    await evaluate(`${toggle}.click()`);
    await waitFor(`!${dock}`);
    await evaluate(`${toggle}.click()`);
    await waitFor(`${dock}?.dataset.page === "page" && !!${dock}.querySelector("[data-slot=artifact-page] iframe")`);
    await chooseInMenu("Paradise");
    await waitFor(`${dock}.dataset.page === "canvas" && ${dock}.querySelectorAll("[data-slot=artifact-frame]").length === 2`);

    // The git changes panel opens at the window's right edge: the design docks beside it instead of covering it.
    await evaluate("window.setChanges(true)");
    await waitFor(`Math.round(window.innerWidth - ${dock}.getBoundingClientRect().right) === 312`);
    // With the diff in the chat's place, the design steps aside, and comes back with the chat.
    await evaluate("window.setDiff(true)");
    await waitFor(`!${dock}`);
    assert.equal(
      await evaluate('getComputedStyle((document.querySelector("[data-dock-layer]") ?? document.body)).getPropertyValue("--artifact-dock")'),
      "",
      "a hidden design reserves nothing",
    );
    await evaluate("window.setDiff(false)");
    await waitFor(`!!${dock}`);
    await evaluate("window.setChanges(false)");
    await waitFor(`Math.round(window.innerWidth - ${dock}.getBoundingClientRect().right) === 12`);

    // Too narrow for all three side panels beside a usable chat, the third to open closes the one opened first, and
    // its button at the top lets go.
    const pressed = (name) => evaluate(`document.querySelector("[data-panel-toggle=${name}]").getAttribute("aria-pressed")`);
    await evaluate("window.setSimulator(true)");
    await waitFor(`document.querySelector("[data-panel-toggle=simulator]")?.getAttribute("aria-pressed") === "true"`);
    assert.equal(await pressed("artifacts"), "true");
    await evaluate("window.setChanges(true)");
    await waitFor(`!${dock}`);
    assert.equal(await pressed("artifacts"), "false", "the designs, opened first, close");
    assert.equal(await pressed("simulator"), "true");
    await evaluate(`${toggle}.click()`);
    await waitFor("!window.simulatorOpen");
    assert.equal(await pressed("simulator"), "false", "then the simulator, opened before the changes panel");
    assert.equal(await pressed("artifacts"), "true");
    await evaluate("window.setChanges(false)");
    await waitFor(`!!${dock} && Math.round(window.innerWidth - ${dock}.getBoundingClientRect().right) === 12`);

    // The design can fill the workspace beside the sidebar, covering the chat, and go back beside it.
    await evaluate('window.expandedEvents = 0; window.addEventListener("milagre:artifact-expanded", () => window.expandedEvents++)');
    await evaluate(`${dock}.querySelector("[aria-label='Fill the window with the artifact']").click()`);
    await waitFor(`${dock}.dataset.full === "true" && Math.round(${dock}.getBoundingClientRect().left) === 260`);
    assert.equal(
      await evaluate('getComputedStyle((document.querySelector("[data-dock-layer]") ?? document.body)).getPropertyValue("--artifact-dock")'),
      "",
      "a full design reserves nothing",
    );
    assert.equal(await evaluate("window.expandedEvents"), 1, "expanding asks the other side panels to close");
    await screenshot("expanded");
    await evaluate(`${dock}.querySelector("[aria-label='Show the Chat beside the artifact']").click()`);
    await waitFor(`!${dock}.dataset.full`);
    // Back beside the chat, the chat makes room for the panel again.
    await waitFor('getComputedStyle((document.querySelector("[data-dock-layer]") ?? document.body)).getPropertyValue("--artifact-dock").trim() === "572px"');
    // Too narrow for a useful chat beside it, the design fills the workspace on its own.
    window.setContentSize(1100, 820);
    await waitFor(`${dock}.dataset.full === "true" && !${dock}.querySelector("[aria-label='Fill the window with the artifact']")`);
    await screenshot("narrow");
    window.setContentSize(1280, 820);
    await waitFor(`!${dock}.dataset.full`);

    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    await waitFor(`!${dock}`);
    assert.equal(
      await evaluate('getComputedStyle((document.querySelector("[data-dock-layer]") ?? document.body)).getPropertyValue("--artifact-dock")'),
      "",
      "closing gives the chat its width back",
    );
    // Restored HTML feedback keeps the person's words without exposing revision controls.
    await evaluate(
      'window.appendFeedback({ choice: { id: "legacy", version: 1, title: "Explanation" }, comments: [{ design: { id: "legacy", version: 1, title: "Explanation" }, text: "Keep the original wording" }] })',
    );
    await waitFor('[...document.querySelectorAll("[data-slot=design-feedback]")].some(node => node.textContent.includes("Keep the original wording"))');
    const legacyFeedback = await evaluate(
      '[...document.querySelectorAll("[data-slot=design-feedback]")].find(node => node.textContent.includes("Keep the original wording")).textContent',
    );
    assert.match(legacyFeedback, /Explanation/);
    assert.match(legacyFeedback, /Artifact/);
    assert.doesNotMatch(legacyFeedback, /v1|version 1|design_read|design_apply|artifact_show|artifact_resolve_comment/);
    // Unknown references still fall back to readable feedback instead of empty bubbles.
    await evaluate(
      'window.appendFeedback({ choice: { id: "missing", version: 1, title: "Missing design", format: "design" }, comments: [{ design: { id: "missing", version: 1, title: "Missing design", format: "design" }, text: "Preserve this older feedback too" }] })',
    );
    await waitFor('!!document.querySelector("[data-slot=design-feedback-text]")');
    assert.match(await evaluate('document.querySelector("[data-slot=design-feedback-text]").textContent'), /Preserve this older feedback too/);
    await evaluate('document.querySelector("[data-slot=design-feedback-text]").scrollIntoView()');
    await screenshot("historical-feedback-text");
    // A design is deleted from its frame on the canvas after a second press, and leaves the canvas and the Chat's cards.
    await evaluate('document.querySelector("[data-panel-toggle=artifacts]").click()');
    await waitFor(`${frames}?.length === 2`);
    await evaluate(`${frame("home")}.querySelector("[data-slot=artifact-more]").click()`);
    await waitFor('!!document.querySelector("[role=menu] [data-slot=artifact-export]")');
    assert.match(await evaluate('document.querySelector("[data-slot=artifact-export]").textContent'), /Export/);
    await screenshot("frame-more-menu");
    await evaluate('document.querySelector("[data-slot=artifact-export]").click()');
    await waitFor('!!document.querySelector("[data-slot=design-export-dialog]")');
    await screenshot("frame-export-dialog");
    await evaluate("document.querySelector(\"[aria-label='Cancel export']\").click()");
    await waitFor('!document.querySelector("[data-slot=design-export-dialog]")');
    // A design whose tokens have dark values switches the frame's mode from the same menu, and the choice stays.
    await evaluate(`${frame("home")}.querySelector("[data-slot=artifact-more]").click()`);
    await waitFor('document.querySelectorAll("[role=menu] [data-slot=artifact-mode]").length === 2');
    await evaluate('[...document.querySelectorAll("[data-slot=artifact-mode]")].find((row) => row.textContent === "Dark").click()');
    await waitFor('!document.querySelector("[role=menu] [data-slot=artifact-mode]")');
    await evaluate(`${frame("home")}.querySelector("[data-slot=artifact-more]").click()`);
    await waitFor('!!document.querySelector("[role=menu] [data-slot=artifact-mode]")');
    assert.equal(
      await evaluate('[...document.querySelectorAll("[data-slot=artifact-mode]")].find((row) => row.textContent === "Dark").getAttribute("aria-checked")'),
      "true",
    );
    await screenshot("frame-mode-menu");
    await evaluate('[...document.querySelectorAll("[data-slot=artifact-mode]")].find((row) => row.textContent === "Light").click()');
    await waitFor('!document.querySelector("[role=menu] [data-slot=artifact-mode]")');
    await evaluate(`${frame("home")}.querySelector("[data-slot=artifact-delete]").click()`);
    await waitFor(`!!${frame("home")}.querySelector("[data-slot=artifact-delete-confirm]")`);
    await screenshot("delete-confirm");
    await evaluate(`[...${frame("home")}.querySelectorAll("button")].find((button) => button.textContent === "Cancel").click()`);
    await waitFor(`!!${frame("home")}.querySelector("[data-slot=artifact-delete]")`);
    assert.equal(await evaluate("window.deletedIds"), undefined, "Cancel deletes nothing");
    await evaluate(`${frame("home")}.querySelector("[data-slot=artifact-delete]").click()`);
    await waitFor(`!!${frame("home")}.querySelector("[data-slot=artifact-delete-confirm]")`);
    await evaluate(`${frame("home")}.querySelector("[data-slot=artifact-delete-confirm]").click()`);
    await waitFor(`${frames}.length === 1 && !${frame("home")}`);
    assert.deepEqual(await evaluate("window.deletedIds"), ["home"]);
    await waitFor('!document.querySelector("[data-slot=artifact-thumb][data-artifact=home]") && !document.querySelector("[data-slot=artifact-group]")');
    await screenshot("deleted");
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    await waitFor(`!${dock}`);
    // The one HTML page, chosen from the panel's menu, keeps its own view with no version/choice/editor controls.
    await evaluate('document.querySelector("[data-panel-toggle=artifacts]").click()');
    await chooseInMenu("Explanation");
    await waitFor(
      `${dock}?.getAttribute("aria-label") === "Artifact" && ${dock}.dataset.page === "page" && !!document.querySelector("[data-slot=artifact-page] iframe")`,
    );
    assert.equal(await evaluate(`${dock}.querySelectorAll('iframe').length`), 1, "a single HTML page is shown");
    assert.equal(await evaluate('!!document.querySelector("[data-artifact=legacy]")'), true);
    await waitFor(`${dock}.querySelector("[data-slot=artifact-share]")`);
    // The page fills the dock, named in the header, with the zoom bar bottom-left.
    assert.equal(await evaluate(`${dock}.querySelector("[data-slot=artifact-dock-title]").textContent`), "Explanation");
    await waitFor(`${dock}.querySelector("[data-slot=artifact-zoom]")?.textContent === "100%"`);
    // Expand through the normal control: the narrow dock's resize handle overlaps its left edge on Linux.
    // Give the click and its 264px bubble room inside the page, without relying on a one-pixel edge hit.
    await evaluate(`${dock}.querySelector('[aria-label="Fill the window with the artifact"]').click()`);
    await waitFor(`${dock}.dataset.full === "true" && ${dock}.querySelector("[data-slot=artifact-page] iframe").getBoundingClientRect().width > 400`);
    await evaluate(`window.showSaveFilePicker = async ({ suggestedName }) => ({
      createWritable: async () => {
        const bytes = [];
        return { write: async chunk => bytes.push(...chunk), close: async () => { window.savedReport = { suggestedName, bytes } } };
      }
    }); true`);
    const buttonStyle = await evaluate(`new Promise(resolve => {
      const frame = ${dock}.querySelector("[data-slot=artifact-page] iframe");
      function focused(event) {
        if (event.source !== frame.contentWindow || event.data?.type !== "test-download-focused") return;
        removeEventListener("message", focused);
        resolve([event.data.display, event.data.radius]);
      }
      addEventListener("message", focused);
      frame.contentWindow.postMessage("test-download-focus", "*");
    })`);
    assert.deepEqual(buttonStyle, ["inline-block", "8px"]);
    const input = window.webContents.debugger;
    if (!input.isAttached()) input.attach("1.3");
    for (const type of ["keyDown", "keyUp"])
      await input.sendCommand("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await waitFor("!!window.savedReport");
    assert.deepEqual(await evaluate("window.savedReport"), { suggestedName: "Monthly report.xlsx", bytes: [80, 75, 0, 255] });
    // In comment mode a click on the page pins a comment there; it opens in a bubble at the pin, as on the canvas, and
    // the page keeps the dock's full width: no comment rail beside it.
    await evaluate(`${dock}.querySelector('button[aria-label="Comment on the page"]').click()`);
    await waitFor(`${dock}.querySelector('button[aria-label="Stop commenting"]')?.getAttribute("aria-pressed") === "true"`);
    await waitFor(`(() => {
      const width = ${dock}.querySelector("[data-slot=artifact-page] iframe").getBoundingClientRect().width;
      const settled = width === window.lastPageWidth;
      window.lastPageWidth = width;
      return settled;
    })()`);
    const heading = await evaluate(
      `(() => { const r = ${dock}.querySelector("[data-slot=artifact-page] iframe").getBoundingClientRect(); return { x: Math.round(r.left + 40), y: Math.round(r.top + 40) }; })()`,
    );
    const pageWidth = await evaluate(`${dock}.querySelector("[data-slot=artifact-page] iframe").getBoundingClientRect().width`);
    const bubbleBox = `${dock}.querySelector("[data-slot=artifact-comment-bubble] [data-slot=artifact-comment-reply] textarea")`;
    // The page's helper may still be starting: click until the bubble opens.
    // sendInputEvent stops at the page's frame; input through the DevTools protocol is hit-tested into it, as a real click.
    for (let attempt = 0; attempt < 20 && !(await evaluate(`!!${bubbleBox}`)); attempt++) {
      for (const type of ["mousePressed", "mouseReleased"])
        await input.sendCommand("Input.dispatchMouseEvent", {
          type,
          x: heading.x,
          y: heading.y,
          button: "left",
          clickCount: 1,
        });
      await delay(250);
    }
    const pageBubble = `${dock}.querySelector("[data-slot=artifact-comment-bubble]")`;
    await waitFor(`!!${bubbleBox}`);
    assert.equal(await evaluate(`!!${dock}.querySelector("[data-slot=artifact-comment-rail]")`), false, "no comment rail beside the page");
    const bubbleAt = await evaluate(`(() => { const r = ${pageBubble}.getBoundingClientRect(); return { x: r.left, y: r.top }; })()`);
    assert.ok(
      Math.abs(bubbleAt.x - heading.x) < 4 && Math.abs(bubbleAt.y - heading.y) < 4,
      `the bubble opens at the pin: ${JSON.stringify({ bubbleAt, heading })}`,
    );
    assert.equal(
      await evaluate(`${dock}.querySelector("[data-slot=artifact-page] iframe").getBoundingClientRect().width`),
      pageWidth,
      "the page keeps its width while commenting",
    );
    await evaluate(`(() => {
      const input = ${bubbleBox};
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(input, "Explain the next step");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await screenshot("artifact-comment-page");
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Enter", modifiers: [process.platform === "darwin" ? "meta" : "control"] });
    await waitFor('window.sent.at(-1).includes("Explain the next step")');
    const htmlComment = await evaluate("window.sent.at(-1)");
    assert.match(htmlComment, /On the artifact "Explanation" \(legacy\), \d+% across and \d+% down, near "How this works 1": Explain the next step/);
    assert.match(htmlComment, /artifact_read.*artifact_show/s);
    assert.doesNotMatch(htmlComment, /version|design_read|design_apply|I chose/);
    await waitFor('window.kept.at(-1).design.format === "html"');
    assert.match(await evaluate("window.kept.at(-1).anchor"), /^h1:1@/, "the host keeps where on the page it was left");
    await waitFor(`!${pageBubble}`);
    const sentPinAt = { x: heading.x + 8, y: heading.y + 8 };
    for (let attempt = 0; attempt < 10 && !(await evaluate(`!!${pageBubble}`)); attempt++) {
      await input.sendCommand("Input.dispatchMouseEvent", { type: "mousePressed", ...sentPinAt, button: "left", clickCount: 1 });
      await input.sendCommand("Input.dispatchMouseEvent", { type: "mouseReleased", ...sentPinAt, button: "left", clickCount: 1 });
      await delay(250);
    }
    await waitFor(`/Explain the next step/.test(${pageBubble}?.textContent ?? "")`);
    await screenshot("artifact-bubble-page");

    // Out of comment mode, text selected on the page offers Highlight and Comment; Comment highlights it and opens a
    // bubble for it, and the agent reads the highlighted text.
    assert.equal(await evaluate(`!!${dock}.querySelector('button[aria-label="Comment on the page"]')`), true, "sending ends comment mode");
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    await waitFor(`!${pageBubble}`);
    const words = { from: { x: heading.x - 30, y: heading.y }, to: { x: heading.x + 90, y: heading.y } };
    const pill = `${dock}.querySelector("[data-slot=artifact-selection-pill]")`;
    for (let attempt = 0; attempt < 10 && !(await evaluate(`!!${pill}`)); attempt++) {
      await input.sendCommand("Input.dispatchMouseEvent", { type: "mousePressed", ...words.from, button: "left", clickCount: 1 });
      await input.sendCommand("Input.dispatchMouseEvent", { type: "mouseMoved", ...words.to, button: "left", buttons: 1 });
      await input.sendCommand("Input.dispatchMouseEvent", { type: "mouseReleased", ...words.to, button: "left", clickCount: 1 });
      await delay(250);
    }
    await waitFor(`!!${pill}`);
    await screenshot("artifact-selection-pill");
    await evaluate(`[...${pill}.querySelectorAll("button")].find((button) => /Comment/.test(button.textContent)).click()`);
    await waitFor(`!${pill} && document.activeElement?.closest("[data-slot=artifact-comment-bubble]")`);
    await evaluate(`(() => {
      const input = document.activeElement;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(input, "Say what this means");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await screenshot("artifact-highlight-comment");
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Enter", modifiers: [process.platform === "darwin" ? "meta" : "control"] });
    await waitFor('window.sent.at(-1).includes("Say what this means")');
    assert.match(await evaluate("window.sent.at(-1)"), /on the text "How this", near "How this works 1": Say what this means/);
    await waitFor('typeof window.kept.at(-1).quote === "string" && window.kept.at(-1).quote.length > 0');
    await evaluate(`${dock}.querySelector('[aria-label="Show the Chat beside the artifact"]').click()`);
    await waitFor(`${dock}.dataset.full !== "true"`);

    // An open Share dialog follows the Chat: when the agent saves, it reads the link again.
    await evaluate(`${shareButton}.click()`);
    await waitFor(`${shareStatus}.startsWith("Live")`);
    assert.deepEqual(
      await evaluate('window.shareCalls.findLast(([kind]) => kind === "list").slice(2)'),
      ["workspace", null],
      "from the page, Share is still the workspace's",
    );
    await evaluate('Object.assign(window.shares.find((share) => share.id === "link-2"), { stale: true, lastError: "Offline." })');
    await delay(100);
    assert.ok((await evaluate(shareStatus)).startsWith("Live"), "nothing re-reads it before a save");
    await evaluate("window.reviseHtml()");
    await waitFor(`${shareStatus} === "Couldn't update: Offline. Retrying."`);
    await screenshot("share-follows-saves");
    await evaluate(`${shareDialog}.querySelector("[aria-label='Close']").click()`);
    await waitFor(`!${shareDialog}`);
    await waitFor('!!document.querySelector("[data-artifact=current-artifact]")');
    const transcriptWheel = await evaluate(`(() => {
      const viewport = document.querySelector('[aria-label="Conversation"]');
      const rect = viewport.getBoundingClientRect();
      return { x: rect.right - 6, y: rect.top + 100, deltaX: 0, deltaY: -viewport.scrollHeight };
    })()`);
    await input.sendCommand("Input.dispatchMouseEvent", { type: "mouseWheel", ...transcriptWheel });
    await waitFor("document.querySelector('[aria-label=\"Conversation\"]').scrollTop === 0");
    await waitFor('document.querySelector("[data-artifact=legacy] iframe")?.srcdoc.includes("How this works 2")');
    await waitFor(
      '[...document.querySelectorAll("[data-slot=design-feedback-comment]")].filter(node => /Keep the original wording|Explain the next step/.test(node.textContent)).every(node => node.querySelector("iframe")?.srcdoc.includes("How this works 2"))',
    );
    await waitFor('document.querySelector("[data-slot=artifact-page] iframe")?.srcdoc.includes("How this works 2")');
    await screenshot("artifact-page-revised");
    await evaluate(`(() => {
      window.htmlTabs = [
        { id: "overview", title: "Overview", html: "<h1>How this works 2</h1>" },
        { id: "headers", title: "Headers", html: "<h1>Cache headers</h1>" },
      ];
      const comment = { id: "ab123456", design: { id: "current-artifact", title: "Explanation", version: 2, format: "html" }, tab: { id: "headers", title: "Headers" }, x: 0.2, y: 0.2, text: "Explain cache headers" };
      window.kept.push(comment);
      window.appendFeedback({ comments: [comment] });
    })()`);
    const tabFeedback =
      '[...document.querySelectorAll("[data-slot=design-feedback-comment]")].find(node => node.textContent.includes("Explain cache headers"))';
    await waitFor(`!!${tabFeedback}`);
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    await waitFor(`!${dock}`);
    await evaluate(`${tabFeedback}.click()`);
    await waitFor('document.querySelector("[data-slot=artifact-page] iframe")?.srcdoc.includes("Cache headers")');
    assert.match(await evaluate(`${dock}.querySelector("header").textContent`), /Headers/);
    if (keepOpen) {
      await chooseInMenu("Paradise");
      await waitFor(`${dock}.dataset.page === "canvas"`);
      await evaluate(`${dock}.querySelector("[aria-label='Comment on a design']").click()`);
      await waitFor(`!!${frame("login")}.querySelector("[data-slot=artifact-comment-layer]")`);
    }
    console.log(
      "PASS: one Artifact button and panel, its title a menu that switches between the canvas and the page in place; live Share links pause, resume, update and stop, per workspace, design and page; a shown design is a card outside the activity with a sandboxed preview at its own screen size that can't make requests; Open docks a canvas of every design at the top right beside the chat (beside the git changes panel, away while the diff replaces the chat, filling the workspace when expanded or narrow), where frames follow revisions and step back through versions, zoom and fit work, wheel over a design pans until the design is clicked, the middle button, the Hand tool and Space drag the canvas from anywhere, choosing reaches the agent at once, and Figma-like pinned comments and areas (with pasted images), replies, highlights on the page, resolving and deleting go from each comment's own reply row and actions, and Escape closes it",
    );
    if (!keepOpen) app.exit(0);
  } catch (error) {
    console.error(error);
    console.error(
      "Artifact cards at failure",
      await evaluate(`Array.from(document.querySelectorAll('[data-slot="artifact-card"]'), card => ({
        id: card.dataset.artifact, bounds: card.getBoundingClientRect().toJSON(),
        mounted: !!card.querySelector("iframe"), revised: card.querySelector("iframe")?.srcdoc.includes("How this works 2"),
      }))`).catch(() => "Renderer unavailable"),
    );
    await screenshot("failure");
    app.exit(1);
  }
}

async function main() {
  await fixtureCheck({
    entry: __filename,
    name: "artifacts-fixture",
    module: "/__artifacts_fixture.tsx",
    route: "/__artifacts__",
    fixture,
    vite: { server: { hmr: false, watch: null } },
    args: process.argv.includes("--preview") ? ["--preview"] : [],
  });
}

runCheck(browserChecks, main);
