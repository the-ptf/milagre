const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const { useAsyncMiddleware } = require("./async-middleware.cjs");

const evaluateIn = (window) => (source) => window.webContents.executeJavaScript(source);

const evaluateWithSource = (window) => async (source) => {
  try {
    return await window.webContents.executeJavaScript(source);
  } catch (error) {
    throw new Error(`${source}: ${error.message}`, { cause: error });
  }
};

const waitForIn = (evaluate, { attempts = 200, delayMs = 25 } = {}) =>
  async function waitFor(source) {
    for (let i = 0; i < attempts; i++) {
      if (await evaluate(source)) return;
      await delay(delayMs);
    }
    throw new Error(`Timed out: ${source}`);
  };

const screenshotOf = (window, { delayMs = 250, invalidate = false, warm = false } = {}) =>
  async function screenshot(name) {
    const dir = process.env.MILAGRE_SCREENSHOT_DIR;
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    if (invalidate) window.webContents.invalidate();
    await delay(delayMs);
    if (warm) {
      // The first capturePage of a hidden window can be blank; it only wakes Chromium's compositor, so save the next frame.
      await window.webContents.capturePage();
      await delay(100);
    }
    fs.writeFileSync(path.join(dir, `${name}.png`), (await window.webContents.capturePage()).toPNG());
  };

const tempProfile = (app, prefix) => app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), prefix)));

const checkProcess = async (entry, url, { env = {}, args = [], spawn: spawnOptions } = {}) => {
  const childEnv = { ...process.env, ...env };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  const child = spawn(require("electron"), [path.resolve(entry), url, ...args], {
    env: childEnv,
    stdio: "inherit",
    ...spawnOptions,
  });
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", (code) => resolve(code ?? 1));
  });
};

const fixtureCheck = async ({ entry, name, module, route, fixture, html, enforce, vite, env, args, spawn: spawnOptions, matchQuery, url }) => {
  const { createServer } = await import("vite");
  const server = await createServer({
    ...vite,
    server: { host: "127.0.0.1", port: 0, ...vite?.server },
    plugins: [
      {
        name,
        ...(enforce ? { enforce } : {}),
        resolveId(id) {
          if (id === module) return id;
        },
        load(id) {
          if (id === module) return fixture;
        },
        configureServer(devServer) {
          useAsyncMiddleware(devServer.middlewares, async (request, response, next) => {
            if ((matchQuery ? request.url?.split("?")[0] : request.url) !== route) return next();
            response.setHeader("Content-Type", "text/html");
            response.end(
              await devServer.transformIndexHtml(
                request.url,
                html ?? `<html><body><div id="root"></div><script type="module" src="${module}"></script></body></html>`,
              ),
            );
          });
        },
      },
    ],
  });
  try {
    await server.listen();
    process.exitCode = await checkProcess(entry, `${server.resolvedUrls.local[0]}${url ?? route.slice(1)}`, { env, args, spawn: spawnOptions });
  } finally {
    await server.close();
  }
};

const runCheck = (browserChecks, main, { exitApp = false } = {}) =>
  (process.versions.electron ? browserChecks() : main()).catch((error) => {
    console.error(error);
    if (exitApp && process.versions.electron) require("electron").app.exit(1);
    else process.exitCode = 1;
  });

module.exports = { evaluateIn, evaluateWithSource, waitForIn, screenshotOf, tempProfile, checkProcess, fixtureCheck, runCheck };
