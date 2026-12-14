const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { runCliUpdate, linkNewestClaudeVersion } = require("./cli-update.cjs");

test("runCliUpdate: claude returns immediately if linkVersion finds compliant version", async () => {
  const executed = [];
  const execImpl = (cmd, opts, callback) => {
    executed.push(cmd);
    callback(null, "", "");
  };
  const inspect = async () => ({ command: "/bin/claude", version: "2.1.287" });
  const linkVersion = () => true;

  const result = await runCliUpdate("claude", { execImpl, inspect, linkVersion, platform: "darwin" });
  assert.equal(result.ok, true);
  assert.equal(result.version, "2.1.287");
  assert.deepEqual(executed, []);
});

test("runCliUpdate: claude install --force latest succeeds", async () => {
  const executed = [];
  let inspections = 0;
  const execImpl = (cmd, opts, callback) => {
    executed.push(cmd);
    callback(null, "Done", "");
  };
  const inspect = async () => {
    inspections += 1;
    if (inspections === 1) {
      return { command: "/bin/claude", version: "2.1.285", problem: "Milagre needs Claude Code 2.1.286 or later" };
    }
    return { command: "/bin/claude", version: "2.1.287" };
  };
  const linkVersion = () => {};

  const result = await runCliUpdate("claude", { execImpl, inspect, linkVersion, platform: "darwin" });
  assert.equal(result.ok, true);
  assert.equal(result.version, "2.1.287");
  assert.deepEqual(executed, ["claude install --force latest"]);
});

test("runCliUpdate: claude falls back to install.sh latest", async () => {
  const executed = [];
  let inspections = 0;
  const execImpl = (cmd, opts, callback) => {
    executed.push(cmd);
    callback(null, "Done", "");
  };
  const inspect = async () => {
    inspections += 1;
    if (inspections <= 2) {
      return { command: "/bin/claude", version: "2.1.285", problem: "Milagre needs Claude Code 2.1.286 or later" };
    }
    return { command: "/bin/claude", version: "2.1.287" };
  };
  const linkVersion = () => {};

  const result = await runCliUpdate("claude", { execImpl, inspect, linkVersion, platform: "darwin" });
  assert.equal(result.ok, true);
  assert.equal(result.version, "2.1.287");
  assert.deepEqual(executed, ["claude install --force latest", "curl -fsSL https://claude.ai/install.sh | bash -s latest"]);
});

test("runCliUpdate: codex update succeeds", async () => {
  const executed = [];
  const execImpl = (cmd, opts, callback) => {
    executed.push(cmd);
    callback(null, "Updated codex", "");
  };
  const inspect = async () => ({ command: "/bin/codex", version: "0.158.0" });

  const result = await runCliUpdate("codex", { execImpl, inspect, platform: "darwin" });
  assert.equal(result.ok, true);
  assert.equal(result.version, "0.158.0");
  assert.deepEqual(executed, ["codex update"]);
});

test("runCliUpdate: returns error when CLI remains broken or outdated", async () => {
  const execImpl = (cmd, opts, callback) => callback(new Error("fail"), "", "failed");
  const inspect = async () => ({ command: "/bin/codex", version: "0.150.0", problem: "Still too old" });

  const result = await runCliUpdate("codex", { execImpl, inspect, platform: "darwin" });
  assert.equal(result.ok, false);
  assert.equal(result.error, "Still too old");
});

// Windows has no symlinked Claude versions: linkNewestClaudeVersion returns false there.
test("linkNewestClaudeVersion: symlinks highest compliant version", { skip: process.platform === "win32" }, () => {
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "claude-link-test-"));
  const versionsDir = path.join(tempHome, ".local/share/claude/versions");
  fs.mkdirSync(versionsDir, { recursive: true });
  fs.writeFileSync(path.join(versionsDir, "2.1.331"), "bin331");
  fs.writeFileSync(path.join(versionsDir, "2.1.333"), "bin333");
  fs.writeFileSync(path.join(versionsDir, "2.1.330"), "bin330");

  const success = linkNewestClaudeVersion(tempHome);
  assert.equal(success, true);
  const targetBin = path.join(tempHome, ".local/bin/claude");
  assert.equal(fs.readlinkSync(targetBin), path.join(versionsDir, "2.1.333"));
  fs.writeFileSync(path.join(versionsDir, "2.1.332"), "bin332");
  assert.equal(linkNewestClaudeVersion(tempHome, "2.1.332"), true);
  assert.equal(fs.readlinkSync(targetBin), path.join(versionsDir, "2.1.332"));

  fs.rmSync(tempHome, { recursive: true, force: true });
});

test("runCliUpdate: antigravity installs the pinned Antigravity release when nothing, or another version, is active", async () => {
  const progress = [];
  const antigravity = (current, update) => ({
    resolve: () => current,
    updateAvailable: () => update,
    install: async ({ onProgress }) => {
      onProgress?.({ phase: "download", received: 1, total: 2 });
      return { version: "1.3.0", changed: true };
    },
  });
  assert.deepEqual(await runCliUpdate("antigravity", { antigravity: antigravity(null, true), onProgress: (event) => progress.push(event) }), {
    ok: true,
    version: "1.3.0",
  });
  assert.deepEqual(progress, [{ phase: "download", received: 1, total: 2 }]);
  assert.deepEqual(await runCliUpdate("antigravity", { antigravity: antigravity({ version: "1.2.0" }, true) }), { ok: true, version: "1.3.0" });
  // Already on the pinned release: nothing to download.
  const current = { ...antigravity({ version: "1.3.0" }, false), install: async () => assert.fail("not installed again") };
  assert.deepEqual(await runCliUpdate("antigravity", { antigravity: current }), { ok: true, version: "1.3.0" });
});

test("runCliUpdate: a failed Antigravity install reports its message and the version still active", async () => {
  const antigravity = {
    resolve: () => ({ version: "1.2.0" }),
    updateAvailable: () => true,
    install: async () => {
      throw new Error("The Antigravity download doesn't match its checksum, so it was discarded.");
    },
  };
  assert.deepEqual(await runCliUpdate("antigravity", { antigravity }), {
    ok: false,
    version: "1.2.0",
    error: "The Antigravity download doesn't match its checksum, so it was discarded.",
  });
  assert.equal((await runCliUpdate("antigravity", {})).ok, false);
});

test("an advertised Claude upgrade runs even when the installed CLI meets the minimum", async () => {
  const commands = [];
  let version = "2.1.288";
  const result = await runCliUpdate("claude", {
    exact: true,
    targetVersion: "2.1.300",
    platform: "darwin",
    linkVersion() {},
    inspect: async () => ({ command: "/bin/claude", version }),
    execImpl: (cmd, _opts, callback) => {
      commands.push(cmd);
      version = "2.1.300";
      callback(null, "", "");
    },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(commands, ["claude install --force 2.1.300"]);
});

test("a failed Codex upgrade cannot report success because the old version still runs", async () => {
  const result = await runCliUpdate("codex", {
    targetVersion: "0.163.0",
    platform: "darwin",
    inspect: async () => ({ command: "/bin/codex", version: "0.160.0" }),
    execImpl: (_cmd, _opts, callback) => callback(new Error("permission denied"), "", ""),
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /permission denied/);
});

test("Codex latest upgrade uses npm and verifies the newly activated version on Windows", async () => {
  let version = "0.160.0";
  const commands = [];
  const result = await runCliUpdate("codex", {
    targetVersion: "0.163.0",
    platform: "win32",
    resolve: async () => "C:\\nodejs\\npm.exe",
    inspect: async () => ({ command: "C:\\codex.cmd", version }),
    execFileImpl: (file, args, opts, callback) => {
      commands.push([file, args]);
      version = "0.163.0";
      callback(null, "", "");
    },
  });
  assert.equal(result.ok, true);
  assert.match(JSON.stringify(commands), /@openai\/codex@latest/);
});

test("a Codex release upgrade runs codex update through its own install first, with its folder first on PATH", async () => {
  let version = "0.163.0";
  const calls = [];
  const result = await runCliUpdate("codex", {
    targetVersion: "0.165.0",
    platform: "darwin",
    channelOf: () => ({ kind: "npm" }),
    inspect: async () => ({ command: "/opt/homebrew/bin/codex", version }),
    execImpl: (cmd, opts, callback) => {
      calls.push({ cmd, first: opts.env.PATH.split(path.delimiter)[0] });
      version = "0.165.0";
      callback(null, "", "");
    },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(calls, [{ cmd: "/opt/homebrew/bin/codex update", first: "/opt/homebrew/bin" }]);
});

test("when codex update leaves the old release, npm runs next and the error names the codex still on PATH", async () => {
  const commands = [];
  const result = await runCliUpdate("codex", {
    targetVersion: "0.165.0",
    platform: "darwin",
    inspect: async () => ({ command: "/Users/me/Library/Application Support/bin/codex", version: "0.163.0" }),
    execImpl: (cmd, _opts, callback) => {
      commands.push(cmd);
      callback(null, "", "");
    },
  });
  assert.deepEqual(commands, ["'/Users/me/Library/Application Support/bin/codex' update", "npm install -g @openai/codex@latest"]);
  assert.equal(result.ok, false);
  assert.match(result.error, /codex at \/Users\/me\/Library\/Application Support\/bin\/codex is still 0\.163\.0/);
});

test("a missing Codex comes from the official installer without prompts, then npm", async () => {
  const executed = [];
  const execImpl = (cmd, opts, callback) => {
    executed.push({ cmd, quiet: opts.env.CODEX_NON_INTERACTIVE, timeout: opts.timeout });
    callback(new Error("failed"), "", "curl: (6) Could not resolve host");
  };
  const inspect = async () => ({ command: null, version: null, problem: "Milagre couldn't find Codex." });
  const result = await runCliUpdate("codex", { execImpl, inspect, refresh() {}, platform: "darwin" });
  assert.deepEqual(
    executed.map((call) => call.cmd),
    ["curl -fsSL https://chatgpt.com/codex/install.sh | sh", "npm install -g @openai/codex@latest"],
  );
  assert.equal(executed[0].quiet, "1");
  assert.ok(executed[0].timeout > 120_000);
  assert.deepEqual(result, { ok: false, version: null, error: "curl: (6) Could not resolve host" });
});

test("a missing Claude skips its own commands and runs the official installer", async () => {
  const executed = [];
  let inspections = 0;
  const execImpl = (cmd, opts, callback) => {
    executed.push(cmd);
    callback(null, "", "");
  };
  const inspect = async () => (++inspections === 1 ? { command: null, problem: "missing" } : { command: "/Users/me/.local/bin/claude", version: "2.1.300" });
  const result = await runCliUpdate("claude", { execImpl, inspect, linkVersion() {}, refresh() {}, platform: "darwin" });
  assert.deepEqual(result, { ok: true, version: "2.1.300" });
  assert.deepEqual(executed, ["curl -fsSL https://claude.ai/install.sh | bash -s latest"]);
});

test("PATH takes in the installer's new folder before the CLI is looked for again", async () => {
  const order = [];
  const execImpl = (cmd, opts, callback) => {
    order.push("install");
    callback(null, "", "");
  };
  let inspections = 0;
  const inspect = async () => {
    order.push("inspect");
    return ++inspections === 1 ? { command: null, problem: "missing" } : { command: "/x/codex", version: "0.160.0" };
  };
  await runCliUpdate("codex", { execImpl, inspect, refresh: () => order.push("refresh"), platform: "darwin" });
  assert.deepEqual(order, ["inspect", "install", "refresh", "inspect"]);
});

test("Windows installs a missing CLI with the official PowerShell installer from System32", async () => {
  for (const [name, script] of [
    ["claude", "irm https://claude.ai/install.ps1 | iex"],
    ["codex", "irm https://chatgpt.com/codex/install.ps1 | iex"],
  ]) {
    const calls = [];
    let inspections = 0;
    const result = await runCliUpdate(name, {
      platform: "win32",
      env: { SystemRoot: "C:\\Windows" },
      inspect: async () => (++inspections === 1 ? { problem: "missing" } : { version: "9.9.9" }),
      resolve: async () => null,
      refresh() {},
      execFileImpl(file, args, options, done) {
        calls.push({ file, args, options });
        done(null, "", "");
      },
    });
    assert.deepEqual(result, { ok: true, version: "9.9.9" });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].file, path.win32.join("C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"));
    assert.deepEqual(calls[0].args, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script]);
    assert.equal(calls[0].options.env.CODEX_NON_INTERACTIVE, "1");
    assert.ok(!calls[0].options.shell);
  }
});

const CASK = { kind: "homebrew-cask", token: "codex", brew: "/opt/homebrew/bin/brew" };

test("Claude repair accepts the latest compatible release even when the minimum is older", async () => {
  for (const channel of [{ ...CASK, token: "claude-code" }, { kind: "installer" }]) {
    const commands = [];
    let version = "2.1.331";
    const repair = () =>
      runCliUpdate("claude", {
        platform: "darwin",
        targetVersion: "2.1.332",
        inspect: async () => ({ command: "/bin/claude", version }),
        channelOf: () => channel,
        release: async () => ({ version: "2.1.346", url: null }),
        linkVersion(_home, target) {
          assert.equal(target, undefined);
        },
        execImpl(cmd, _opts, callback) {
          commands.push(cmd);
          version = "2.1.346";
          callback(null, "", "");
        },
      });
    assert.deepEqual(await repair(), { ok: true, version: "2.1.346" });
    assert.deepEqual(await repair(), { ok: true, version: "2.1.346" });
    assert.deepEqual(commands, [channel.kind === "installer" ? "claude install --force latest" : "/opt/homebrew/bin/brew upgrade --cask claude-code"]);
  }
});

test("a changed Homebrew release stops a Claude update before any command runs", async () => {
  const result = await runCliUpdate("claude", {
    platform: "darwin",
    exact: true,
    targetVersion: "2.1.300",
    inspect: async () => ({ command: "/opt/homebrew/bin/claude", version: "2.1.299" }),
    channelOf: () => ({ ...CASK, token: "claude-code" }),
    release: async () => ({ version: "2.1.301" }),
    execImpl: () => assert.fail("unexpected Homebrew command"),
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /2.1.300/);
});

test("a failed Homebrew refresh stops Claude before reading stale metadata or upgrading", async () => {
  const commands = [];
  const result = await runCliUpdate("claude", {
    platform: "darwin",
    exact: true,
    targetVersion: "2.1.346",
    inspect: async () => ({ command: "/opt/homebrew/bin/claude", version: "2.1.344" }),
    channelOf: () => ({ ...CASK, token: "claude-code" }),
    release: async () => ({ version: "2.1.346" }),
    execImpl(cmd, _opts, callback) {
      commands.push(cmd);
      callback(new Error("offline"), "", "Error: Could not fetch metadata");
    },
  });
  assert.deepEqual(commands, ["/opt/homebrew/bin/brew update"]);
  assert.equal(result.ok, false);
  assert.match(result.error, /Could not fetch metadata/);
});

test("Claude checks Homebrew's actual selection before upgrading and requires the exact installed version", async () => {
  for (const kind of ["homebrew-cask", "homebrew-formula"]) {
    for (const [selected, actual] of [["2.1.301"], [null], ["2.1.300", "2.1.301"], ["2.1.300", "2.1.300"]]) {
      let installed = "2.1.299";
      let cached = "2.1.299";
      const commands = [];
      const result = await runCliUpdate("claude", {
        platform: "darwin",
        exact: true,
        targetVersion: "2.1.300",
        inspect: async () => ({ command: "/opt/homebrew/bin/claude", version: installed }),
        channelOf: () => ({ ...CASK, kind, token: "claude-code" }),
        release: async () => ({ version: "2.1.300", url: null }),
        execImpl(cmd, opts, callback) {
          commands.push(cmd);
          if (cmd === "/opt/homebrew/bin/brew update") {
            cached = selected;
            return callback(null, "", "");
          }
          assert.equal(opts.env.HOMEBREW_NO_AUTO_UPDATE, "1");
          if (cmd.includes(" info ")) {
            const info = kind === "homebrew-cask" ? { casks: [{ version: cached }] } : { formulae: [{ versions: { stable: cached } }] };
            return callback(null, cached ? JSON.stringify(info) : "invalid", "");
          }
          assert.match(cmd, /brew upgrade /);
          installed = actual;
          callback(null, "", "");
        },
      });
      assert.equal(result.ok, actual === "2.1.300");
      assert.equal(commands.length, actual ? 3 : 2);
      assert.equal(commands[0], "/opt/homebrew/bin/brew update");
      assert.match(commands[1], /brew info /);
      if (actual === "2.1.301") assert.match(result.error, /2.1.301/);
      assert.equal(installed, actual ?? "2.1.299");
    }
  }
});

test("a Codex from a Homebrew cask updates only through Homebrew, never npm over Homebrew's file", async () => {
  let version = "0.170.0";
  const commands = [];
  const progress = [];
  const result = await runCliUpdate("codex", {
    targetVersion: "0.171.0",
    platform: "darwin",
    channelOf: () => CASK,
    inspect: async () => ({ command: "/opt/homebrew/bin/codex", version }),
    release: async () => ({ version: "0.171.0", url: "https://example.test/codex.tar.gz" }),
    sizeOf: async () => 1000,
    watch: ({ onProgress }) => {
      onProgress({ phase: "download", received: 400, total: 1000 });
      return () => progress.push("stopped");
    },
    onProgress: (event) => progress.push(event),
    execImpl: (cmd, opts, callback) => {
      commands.push({ cmd, env: opts.env.HOMEBREW_NO_ENV_HINTS });
      version = "0.171.0";
      callback(null, "", "");
    },
  });
  assert.deepEqual(result, { ok: true, version: "0.171.0" });
  assert.deepEqual(commands, [{ cmd: "/opt/homebrew/bin/brew upgrade --cask codex", env: "1" }]);
  assert.deepEqual(progress, [{ phase: "download", received: 0, total: 1000 }, { phase: "download", received: 400, total: 1000 }, "stopped"]);
});

test("a failed Homebrew update reports Homebrew's error line and its installer output", async () => {
  const commands = [];
  const stdout = Array.from({ length: 12 }, (_, index) => `Download step ${index + 1}`).join("\n");
  const stderr = "==> Downloading codex\ncurl: (28) Operation timed out\nError: codex: Download failed\nWarning: something else";
  const result = await runCliUpdate("codex", {
    targetVersion: "0.171.0",
    platform: "darwin",
    channelOf: () => CASK,
    inspect: async () => ({ command: "/opt/homebrew/bin/codex", version: "0.170.0" }),
    release: async () => ({ version: "0.171.0", url: null }),
    execImpl: (cmd, _opts, callback) => {
      commands.push(cmd);
      callback(Object.assign(new Error(`Command failed: ${cmd}\n${stderr}`), { code: 1 }), stdout, stderr);
    },
  });
  assert.equal(commands.length, 1);
  assert.equal(result.ok, false);
  assert.equal(result.error, "Error: codex: Download failed");
  assert.equal(result.log, `${stdout}\n${stderr}`);
});

test("a Homebrew run that leaves the old version says so instead of naming npm", async () => {
  const result = await runCliUpdate("codex", {
    targetVersion: "0.171.0",
    platform: "darwin",
    channelOf: () => CASK,
    inspect: async () => ({ command: "/opt/homebrew/bin/codex", version: "0.170.0" }),
    release: async () => ({ version: "0.171.0", url: null }),
    execImpl: (_cmd, _opts, callback) => callback(null, "Warning: Not upgrading codex, the latest version is already installed", ""),
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, "Homebrew didn't install Codex 0.171.0. Codex is still 0.170.0.");
});

test("an outdated Codex from Homebrew is brought up to date by Homebrew alone", async () => {
  let version = "0.150.0";
  const commands = [];
  const result = await runCliUpdate("codex", {
    platform: "darwin",
    channelOf: () => CASK,
    refresh: () => {},
    inspect: async () =>
      version === "0.150.0" ? { command: "/opt/homebrew/bin/codex", version, problem: "too old" } : { command: "/opt/homebrew/bin/codex", version },
    execImpl: (cmd, _opts, callback) => {
      commands.push(cmd);
      version = "0.171.0";
      callback(null, "", "");
    },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(commands, ["/opt/homebrew/bin/brew upgrade --cask codex"]);
});
