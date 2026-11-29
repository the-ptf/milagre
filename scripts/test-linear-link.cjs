// Real Electron checks for Linear issue links: the command palette's picker links a Worktree, the hover card hints the PR line, and the row menu has no Linear item.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { useAsyncMiddleware } = require("./async-middleware.cjs");

const fixture = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import '/src/styles.css';
import { ChatRow } from '/src/components/sidebar/ChatRow';
import { LinkIssueHost, requestLinkIssue } from '/src/components/LinkIssueDialog';
const issues = [
  { key: 'ENG-1', title: 'Fix login redirect', url: 'https://linear.app/acme/issue/ENG-1', branchName: 'eng-1-fix-login-redirect', state: { name: 'In Progress', type: 'started', color: '#f2c94c' } },
  { key: 'ENG-2', title: 'Dark mode tokens', url: 'https://linear.app/acme/issue/ENG-2', branchName: 'eng-2-dark-mode-tokens', description: 'Share the palette.', state: { name: 'Backlog', type: 'backlog', color: '#8e8e93' } },
];
window.__link = [];
window.milagre = {
  listEditors: async () => [],
  listLinearIssues: async (query) => {
    const search = (query ?? '').trim().toLowerCase();
    return { issues: issues.filter((issue) => !search || (issue.key + ' ' + issue.title).toLowerCase().includes(search)) };
  },
  linkWorktreeIssue: async (request) => (window.__link.push(request), { mode: 'linked', project: { state: {} } }),
};
window.requestLinkIssue = requestLinkIssue;
const actions = {};
const rows = [
  // Own Worktree stored as ENG-1 on a milagre/ branch: the card explains the PR line.
  { id: 'chat-stored', label: 'Stored link', mark: 'idle', details: { branch: 'milagre/login-fix-cd34', path: '/worktrees/stored', linkable: true, linearKey: 'ENG-1', linearIssue: issues[0] } },
  // Stored ENG-1 on a branch that names it: no hint in the card.
  { id: 'chat-named', label: 'Named branch', mark: 'idle', details: { branch: 'eng-1-fix-login-redirect', path: '/worktrees/named', linkable: true, linearKey: 'ENG-1', linearIssue: issues[0] } },
];
function Fixture() {
  return (
    <div style={{ padding: 40, width: 760, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ width: 280 }}>
        {rows.map((row) => (
          <div key={row.id} data-row={row.id}>
            <ChatRow item={row} active={false} collapsed={false} onPick={() => {}} actions={actions} />
          </div>
        ))}
      </div>
      <LinkIssueHost />
    </div>
  );
}
createRoot(document.getElementById('root')).render(<Fixture />);
`;

async function checks(url) {
  const { app, BrowserWindow } = require("electron");
  app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), "milagre-linear-link-")));
  await app.whenReady();
  const window = new BrowserWindow({ width: 900, height: 700, show: false, webPreferences: { backgroundThrottling: false } });
  const evaluate = (source) => window.webContents.executeJavaScript(source);
  async function waitFor(source) {
    for (let n = 0; n < 200; n++) {
      if (await evaluate(source)) return;
      await delay(25);
    }
    throw new Error("Timed out: " + source);
  }
  const rowEl = (id) => `document.querySelector('[data-row="${id}"]')`;
  async function hover(id) {
    await evaluate(`${rowEl(id)}.firstElementChild.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }))`);
    await delay(700);
  }
  async function screenshot(name) {
    if (!process.env.MILAGRE_SCREENSHOT_DIR) return;
    await delay(250);
    fs.mkdirSync(process.env.MILAGRE_SCREENSHOT_DIR, { recursive: true });
    fs.writeFileSync(path.join(process.env.MILAGRE_SCREENSHOT_DIR, name + ".png"), (await window.webContents.capturePage()).toPNG());
  }
  const errors = [];
  window.webContents.on("console-message", (details) => {
    if (details.level === "error") errors.push(details.message);
  });
  try {
    await window.loadURL(url);
    await waitFor(`!!document.querySelector('[data-row="chat-stored"]')`);
    await evaluate(`${rowEl("chat-stored")}.firstElementChild.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 60, clientY: 50 }))`);
    await waitFor(`!!document.querySelector('[data-chat-menu]')`);
    const labels = await evaluate(`[...document.querySelectorAll('[data-chat-menu] [data-menu-row]')].map((el) => el.textContent.trim())`);
    assert.equal(
      labels.some((label) => /issue/i.test(label)),
      false,
      `the row menu has no Linear item: ${labels}`,
    );
    await evaluate(`document.querySelector('[data-chat-menu]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await waitFor(`!document.querySelector('[data-chat-menu]')`);

    await evaluate(`window.requestLinkIssue({ projectPath: '/fixture', worktreeId: 3 })`);
    await waitFor(`document.querySelectorAll('[data-linear-link-picker] [data-linear-issue-row]').length === 2`);
    await screenshot("link-picker");
    await evaluate(`[...document.querySelectorAll('[data-linear-link-picker] [data-linear-issue-row] button')][1].click()`);
    await waitFor(`!document.querySelector('[data-linear-link-picker]') && window.__link.length === 1`);
    assert.deepEqual(
      await evaluate(`window.__link`),
      [{ projectPath: "/fixture", worktreeId: 3, key: "ENG-2" }],
      "the palette's picker links the Chat's Worktree",
    );

    await hover("chat-stored");
    assert.equal(
      await evaluate(`document.querySelector('[data-chat-card-link-hint]')?.textContent`),
      'Add "Fixes ENG-1" to the PR description so Linear tracks it.',
      "the hint shows under the issue line",
    );
    await screenshot("link-hover-hint");
    await evaluate(`${rowEl("chat-stored")}.firstElementChild.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, pointerType: 'mouse' }))`);
    await delay(600);
    await hover("chat-named");
    assert.equal(await evaluate(`!!document.querySelector('[data-chat-card-link-hint]')`), false, "no hint when the branch names the key");

    assert.deepEqual(errors, []);
    console.log(
      "PASS: the palette's Link Linear issue picker links the Worktree; a linked Worktree's card hints the PR line unless the branch names the key; the row menu has no Linear item",
    );
    app.exit(0);
  } catch (error) {
    console.error(error);
    console.error(errors);
    await screenshot("failure");
    app.exit(1);
  }
}

async function main() {
  const { createServer } = await import("vite");
  const { spawn } = require("node:child_process");
  const server = await createServer({
    configFile: path.resolve(__dirname, "../apps/desktop/vite.config.ts"),
    cacheDir: path.resolve(__dirname, "../node_modules/.vite-linear-link"),
    server: { host: "127.0.0.1", port: 0 },
    plugins: [
      {
        name: "linear-link-fixture",
        enforce: "pre",
        resolveId(id) {
          if (id === "/__linear_link_fixture.tsx") return id;
        },
        load(id) {
          if (id === "/__linear_link_fixture.tsx") return fixture;
        },
        configureServer(server) {
          useAsyncMiddleware(server.middlewares, async (request, response, next) => {
            if (!request.url.startsWith("/__linear-link")) return next();
            response.setHeader("Content-Type", "text/html");
            response.end(
              await server.transformIndexHtml(
                request.url,
                '<html><body><div id="root"></div><script type="module" src="/__linear_link_fixture.tsx"></script></body></html>',
              ),
            );
          });
        },
      },
    ],
  });
  try {
    await server.listen();
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(require("electron"), [__filename, server.resolvedUrls.local[0] + "__linear-link"], { env, stdio: "inherit" });
    process.exitCode = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code) => resolve(code ?? 1));
    });
  } finally {
    await server.close();
  }
}
(process.versions.electron ? checks(process.argv[2]) : main()).catch((error) => {
  console.error(error);
  if (process.versions.electron) require("electron").app.exit(1);
  else process.exitCode = 1;
});
