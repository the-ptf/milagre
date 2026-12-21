const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { createBrowserAdapter } = require("./browsers-cdp.cjs");
const { browserPageToolDefinitions } = require("./chat-browser-tools.cjs");

async function until(read, description) {
  const deadline = Date.now() + 15000;
  let last;
  while (Date.now() < deadline) {
    try {
      const value = await read();
      if (value) return value;
    } catch (error) {
      last = error;
    }
    await delay(25);
  }
  throw new Error(`Timed out: ${description}: ${last?.message ?? ""}`);
}

function devToolsPort(child) {
  return new Promise((resolve, reject) => {
    let output = "";
    child.stderr.setEncoding("utf8").on("data", (chunk) => {
      output += chunk;
      const port = output.match(/DevTools listening on ws:\/\/[^:]+:(\d+)\//)?.[1];
      if (port) resolve(Number(port));
    });
    child.once("error", reject);
    child.once("exit", (code, signal) => reject(new Error(`Chrome stopped before DevTools started (${code ?? signal}): ${output}`)));
  });
}

test("browser tools give refs to same-origin iframe controls", async (t) => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "scout-browser-iframe-"));
  const chrome = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium-browser",
    "/usr/bin/chromium",
  ].find((file) => require("node:fs").existsSync(file));
  const child = spawn(
    chrome,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--use-mock-keychain",
      "--password-store=basic",
      "--no-first-run",
      "--no-default-browser-check",
      "--no-sandbox",
      "--disable-background-networking",
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"], detached: true },
  );
  let session;
  t.after(async () => {
    session?.close();
    const stopped = once(child, "exit");
    process.kill(-child.pid, "SIGTERM");
    await Promise.race([
      stopped,
      delay(5000).then(() => {
        if (child.exitCode === null && child.signalCode === null) process.kill(-child.pid, "SIGKILL");
      }),
    ]);
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const port = await devToolsPort(child);
  const target = await until(async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((p) => p.type === "page"), "page");
  session = await createBrowserAdapter().session({ host: "127.0.0.1", port }, target.id);
  await session.send("Page.enable");
  const { frameTree } = await session.send("Page.getFrameTree");
  await session.send("Page.setDocumentContent", {
    frameId: frameTree.frame.id,
    html: `<!doctype html><title>Embedded form fixture</title>
      <button id="outside" onclick="this.textContent='Outside clicked'">Outside button</button>
      <iframe title="Embedded checkout" srcdoc="<label>Cardholder name<input name='cardholder'></label><button onclick='this.textContent=&quot;Embedded clicked&quot;'>Embedded Pay</button>"></iframe>`,
  });
  await until(
    async () =>
      (
        await session.send("Runtime.evaluate", {
          expression: `document.querySelector('iframe')?.contentDocument?.querySelector('input')?.name === 'cardholder'`,
          returnByValue: true,
        })
      ).result?.value,
    "iframe input loaded",
  );
  const state = {};
  const tools = Object.fromEntries(
    browserPageToolDefinitions(
      "/fixture#1",
      {
        devtools: async () => ({ target, session, state, panel: false }),
        list: async () => ({ targets: [target] }),
      },
      {},
    ).map((tool) => [tool.name, tool]),
  );
  let tree;
  await t.test("top document controls have refs and can be clicked", async () => {
    tree = await tools.browser_snapshot.run({});
    const line = tree.split("\n").find((line) => line.includes("Outside button"));
    assert.ok(line);
    await tools.browser_click.run({ ref: line.match(/ref=(@e\d+)/)[1] });
    assert.equal(
      (
        await session.send("Runtime.evaluate", {
          expression: `document.getElementById('outside').textContent`,
          returnByValue: true,
        })
      ).result.value,
      "Outside clicked",
    );
  });
  await t.test("Chromium exposes the embedded input and button when its frame is queried", async () => {
    const { frameTree: all } = await session.send("Page.getFrameTree");
    assert.equal(all.childFrames.length, 1);
    const { nodes } = await session.send("Accessibility.getFullAXTree", { frameId: all.childFrames[0].frame.id });
    assert.ok(nodes.some((node) => node.role?.value === "textbox" && node.name?.value === "Cardholder name"));
    assert.ok(nodes.some((node) => node.role?.value === "button" && node.name?.value === "Embedded Pay"));
  });
  await t.test("snapshot gives refs to the embedded form fields", async () => {
    tree = await tools.browser_snapshot.run({});
    assert.match(tree, /textbox "Cardholder name".*ref=@e\d+/);
    assert.match(tree, /button "Embedded Pay".*ref=@e\d+/);
  });
  await t.test("browser_wait sees visible text within the embedded form", async () => {
    await tools.browser_wait.run({ text: "Embedded Pay", timeoutMs: 100 });
  });
  await t.test("fill and click work on embedded controls by their snapshot refs", async () => {
    tree = await tools.browser_snapshot.run({});
    await tools.browser_fill.run({ ref: tree.match(/textbox "Cardholder name".*ref=(@e\d+)/)[1], text: "Test Cardholder" });
    await tools.browser_click.run({ ref: tree.match(/button "Embedded Pay".*ref=(@e\d+)/)[1] });
    const { result } = await session.send("Runtime.evaluate", {
      expression: `JSON.stringify([document.querySelector('iframe').contentDocument.querySelector('input').value, document.querySelector('iframe').contentDocument.querySelector('button').textContent])`,
      returnByValue: true,
    });
    assert.deepEqual(JSON.parse(result.value), ["Test Cardholder", "Embedded clicked"]);
  });
});
