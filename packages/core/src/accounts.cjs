const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { randomUUID } = require("node:crypto");
const { withCancellations, readCancellations } = require("./account-continuations.cjs");
const { spawnCommand, execCommand } = require("./agents/command.cjs");
const { CodexRpc } = require("./agents/codex-rpc.cjs");
const { killTree } = require("./agents/process-tree.cjs");
const { preparePrivateDirectory } = require("./private-files.cjs");
const { inheritMcp } = require("./account-mcp.cjs");
const { AMBIENT_ENV } = require("./agents/antigravity-install.cjs");
const { SUBSCRIPTION_MESSAGE, inspectAntigravityAccount, prepareAntigravityProfile, signInAntigravity } = require("./antigravity-account.cjs");
const { inspectKiroAccount } = require("./kiro-account.cjs");
const { inspectGrokAccount } = require("./grok-account.cjs");
const { inspectOpenCodeAccount, openCodeDataDir } = require("./opencode-account.cjs");
const { piEnvironment, piReady } = require("./agents/pi-profile.cjs");
const { grokEnvironment, prepareGrokProfile } = require("./agents/grok-profile.cjs");
const { PI_SIGNED_OUT_MESSAGE } = require("./agents/events.cjs");
const { PROVIDERS, currentProvider, withCurrentProviders } = require("@milagre/shared/providers");

const { scopeKey, scopeFromKey } = require("@milagre/shared/chat-scopes");
const validScope = (key) => {
  scopeKey(scopeFromKey(key));
  return key;
};

// Antigravity has no terminal login to inherit (Milagre installs it itself, and its ACP server keeps its
const ANTIGRAVITY_DEFAULT = "antigravity-default";
const PI_PROFILE = "pi";
const GROK_PROFILE = "grok";
// Where the profile lived while Pi ran only Ollama models; its sessions resume Chats from then.
const OLLAMA_PI_PROFILE = "ollama-pi";
// Kiro has one Account, the one kiro-cli is signed in to. Signing in to Identity Center takes the organization's start
// URL and region, so it happens in a terminal; Milagre neither adds Kiro Accounts nor signs them in.
const PI_ACCOUNT_MESSAGE =
  "Pi uses the providers it is connected to on this computer. Run `pi auth login <provider>` in a terminal to connect one, then refresh.";
const KIRO_SIGN_IN_MESSAGE = "Kiro uses the account kiro-cli is signed in to. Run `kiro-cli login` in a terminal to sign in or switch, then refresh.";
const GROK_SIGN_IN_MESSAGE = "Grok uses the account `grok login` is signed in to. Run `grok login` in a terminal to sign in or switch, then refresh.";
const text = (value) => (typeof value === "string" ? value.slice(0, 200) : undefined);
const BROWSER_SIGN_IN_MESSAGE = "Finish signing in in the browser on your computer.";
const CODE_SIGN_IN_MESSAGE = "Finish signing in in the browser on your computer, or open the sign-in link on this device and paste the code it shows.";
const SIGN_IN_LINK = /visit:\s*(https:\/\/\S+)/;
const SIGN_IN_FAILURE = /Couldn't log in:\s*(.+)/;
const CODE_WAIT_MS = 30_000;
const signingIn = (entry) =>
  entry.url ? { state: "signing-in", message: CODE_SIGN_IN_MESSAGE, signInUrl: entry.url } : { state: "signing-in", message: BROWSER_SIGN_IN_MESSAGE };
const validCode = (value) => typeof value === "string" && /^[\x21-\x7e]{1,2000}$/.test(value.trim());

const OPENCODE_SIGN_IN_MESSAGE =
  "OpenCode uses its own sign-in: run `opencode auth login` in a terminal and sign in to the OpenCode Console for your Go subscription. Zen's free models need none. Refresh after signing in.";
const SIGN_IN_ELSEWHERE = { kiro: KIRO_SIGN_IN_MESSAGE, grok: GROK_SIGN_IN_MESSAGE, opencode: OPENCODE_SIGN_IN_MESSAGE, pi: PI_ACCOUNT_MESSAGE };
const LABEL_ERROR = "Enter an account name of 1 to 80 characters.";
const DEFAULT_LABELS = { antigravity: "Default account", pi: "This computer" };
const CODEX_CREDENTIALS = ["OPENAI_API_KEY", "CODEX_API_KEY", "CODEX_ACCESS_TOKEN"];
const CLAUDE_CREDENTIALS = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_PROFILE",
];
const validLabel = (label) => typeof label === "string" && label.trim().length > 0 && label.trim().length <= 80;
const sameIdentity = (a, b) => a.state === b.state && a.email === b.email && a.plan === b.plan;

// Accounts saved under a provider's earlier id (Ollama's became Pi's) read under the current one.
function withCurrentAccountProviders(raw) {
  const scopes = raw.scopes && typeof raw.scopes === "object" ? Object.entries(raw.scopes) : null;
  return {
    ...raw,
    selected: withCurrentProviders(raw.selected),
    labels: withCurrentProviders(raw.labels),
    accounts: Array.isArray(raw.accounts) ? raw.accounts.map((account) => ({ ...account, provider: currentProvider(account?.provider) })) : raw.accounts,
    scopes: scopes ? Object.fromEntries(scopes.map(([scope, choices]) => [scope, withCurrentProviders(choices)])) : raw.scopes,
  };
}

// Pi runs from a profile Milagre owns (see pi-profile.cjs), never ~/.pi itself.
function piProfile(root) {
  const dir = path.join(root, PI_PROFILE);
  const previous = path.join(root, OLLAMA_PI_PROFILE);
  if (!fs.existsSync(dir) && fs.existsSync(previous)) fs.renameSync(previous, dir);
  preparePrivateDirectory(root);
  preparePrivateDirectory(dir);
  return dir;
}

// Grok runs from a profile Milagre owns (grok-profile.cjs), never the user's GROK_HOME itself. Made once per root.
const grokProfiles = new Map();
function grokProfile(root, env) {
  if (!grokProfiles.has(root)) {
    try {
      preparePrivateDirectory(root);
      grokProfiles.set(root, prepareGrokProfile(path.join(root, GROK_PROFILE), { env }));
    } catch (error) {
      throw Object.assign(new Error(`Milagre couldn't set up Grok's profile: ${error.message}`), { profileSetup: true });
    }
  }
  return grokProfiles.get(root);
}

// The default Account's environment: Pi and Grok run from Milagre's own profiles, the rest from the user's CLI.
function defaultEnvironment(provider, env, root) {
  if (provider === "pi") return piEnvironment(env, piProfile(root));
  if (provider === "grok") return grokEnvironment(env, grokProfile(root, env));
  return { ...env };
}

// A profile Milagre can't make (a symlink Windows refuses without Developer Mode) leaves only that provider unavailable.
async function inspectWithProfile(provider, command, profileEnvironment, inspect) {
  let env;
  try {
    env = profileEnvironment();
  } catch (error) {
    return { state: "error", message: error.message };
  }
  return inspect(provider, { command, env });
}

// Where an Account's profile lives. Kiro, Grok and OpenCode have one Account, their CLI's own sign-in.
function accountDirectory({ provider, id, root, home, env }) {
  if (provider === "antigravity") return path.join(root, id === "default" ? ANTIGRAVITY_DEFAULT : id);
  if (provider === "opencode") return openCodeDataDir(env);
  if (provider === "kiro" || provider === "grok") return path.join(home, `.${provider}`);
  return id === "default"
    ? path.resolve(env[provider === "codex" ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR"] || path.join(home, `.${provider}`))
    : path.join(root, id);
}

async function inspectAccount(provider, { command, env }) {
  if (provider === "antigravity") return inspectAntigravityAccount({ env });
  if (provider === "pi") return (await piReady({ env })) ? { state: "ready", email: "", plan: "" } : { state: "error", message: PI_SIGNED_OUT_MESSAGE };
  if (provider === "grok") return inspectGrokAccount({ env });
  if (provider === "opencode") return inspectOpenCodeAccount({ env });
  if (provider === "kiro") {
    const identity = await inspectKiroAccount({ command, env });
    return { state: identity.state, email: text(identity.email), plan: text(identity.plan), message: identity.message };
  }
  if (provider === "claude")
    return new Promise((resolve) => {
      execCommand(command, ["auth", "status"], { env, encoding: "utf8", timeout: 10000 }, (_error, stdout) => {
        try {
          const raw = String(stdout);
          const info = JSON.parse(raw.slice(raw.indexOf("{")));
          resolve({ state: info.loggedIn ? "ready" : "signed-out", email: text(info.email), plan: text(info.subscriptionType || info.authMethod) });
        } catch {
          // oxlint-disable-next-line promise/no-multiple-resolved -- the catch only runs when parsing threw before resolve, and a promise ignores later resolves anyway
          resolve({ state: "error", message: "Could not check this account. Try Refresh." });
        }
      })?.stdin?.end();
    });
  const rpc = new CodexRpc({ command, env, cwd: os.homedir() });
  try {
    rpc.start();
    await rpc.request("initialize", { clientInfo: { name: "milagre", version: "0.1.0" }, capabilities: null }, { timeoutMs: 10000 });
    rpc.notify("initialized");
    const { account, requiresOpenaiAuth } = await rpc.request("account/read", { refreshToken: false }, { timeoutMs: 8000 });
    return {
      state: account || requiresOpenaiAuth === false ? "ready" : "signed-out",
      email: text(account?.email),
      plan: text(account?.planType || account?.type),
    };
  } catch {
    return { state: "error", message: "Could not check this account. Try Refresh." };
  } finally {
    rpc.close();
  }
}

function signInEntry(stop) {
  const entry = { stop, timer: null, child: null, url: null, output: "", settle: null };
  entry.done = new Promise((resolve) => {
    entry.settle = resolve;
  });
  return entry;
}

// Claude Code prints a sign-in link and waits for its code on stdin, so another device can finish the sign-in.
function spawnCliSignIn(spawn, { provider, command, env, home }, finish) {
  const claude = provider === "claude";
  const child = spawn(command, claude ? ["auth", "login", "--claudeai"] : ["login"], {
    env,
    cwd: home,
    stdio: claude ? ["pipe", "pipe", "pipe"] : ["ignore", "ignore", "ignore"],
    detached: true,
    windowsHide: true,
  });
  const entry = signInEntry(() => void killTree(child, { graceMs: 100 }).catch(() => {}));
  if (claude) {
    entry.child = child;
    const read = (chunk) => {
      entry.output = (entry.output + String(chunk)).slice(-8000);
      entry.url ??= entry.output.match(SIGN_IN_LINK)?.[1] ?? null;
    };
    child.stdout?.on("data", read);
    child.stderr?.on("data", read);
    child.stdin?.on("error", () => {});
  }
  child.once("error", () => finish(false));
  child.once("close", (code) => finish(code === 0, { cliMessage: entry.output.match(SIGN_IN_FAILURE)?.[1]?.trim() }));
  return entry;
}

async function sendSignInCode(entry, entered) {
  if (!entry) throw new Error("This sign-in has ended. Start it again.");
  if (!entry.child?.stdin?.writable) throw new Error("This sign-in doesn't take a code. Finish it in the browser on your computer.");
  if (!validCode(entered)) throw new Error("Paste the whole code from the sign-in page.");
  entry.child.stdin.write(`${entered.trim()}\n`);
  await Promise.race([entry.done, new Promise((resolve) => setTimeout(resolve, CODE_WAIT_MS).unref?.())]);
}

function defaultAccount(saved, provider) {
  const label = saved.labels[provider];
  return label ? { id: "default", provider, label, renamed: true } : { id: "default", provider, label: DEFAULT_LABELS[provider] ?? "Connected CLI account" };
}

function withLabel(saved, provider, id, label) {
  const reset = id === "default" && typeof label === "string" && !label.trim();
  if (!reset && !validLabel(label)) throw new Error(LABEL_ERROR);
  if (id !== "default") return { ...saved, accounts: saved.accounts.map((a) => (a.provider === provider && a.id === id ? { ...a, label: label.trim() } : a)) };
  const labels = { ...saved.labels };
  if (reset) delete labels[provider];
  else labels[provider] = label.trim();
  return { ...saved, labels };
}

function scrubClaudeSettings(configFile) {
  if (!fs.existsSync(configFile)) return;
  let settings;
  try {
    settings = JSON.parse(fs.readFileSync(configFile, "utf8"));
  } catch {
    throw new Error("Claude settings could not be read. Fix settings.json before adding an account.");
  }
  delete settings.apiKeyHelper;
  fs.writeFileSync(configFile, JSON.stringify(settings), { mode: 0o600 });
}

function withAssignment(saved, scope, provider, id) {
  const choices = { ...saved.scopes[scope] };
  if (id === null) delete choices[provider];
  else choices[provider] = id;
  const scopes = { ...saved.scopes };
  if (Object.keys(choices).length) scopes[scope] = choices;
  else delete scopes[scope];
  const ids = { ...saved.assignmentIds?.[scope], [provider]: randomUUID() };
  return { ...saved, scopes, assignmentIds: { ...saved.assignmentIds, [scope]: ids } };
}

function writeAccounts(file, next) {
  preparePrivateDirectory(path.dirname(file));
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    const document = Object.keys(next.cancellations ?? {}).length ? { pendingChatCancellations: next } : next;
    fs.writeFileSync(temp, JSON.stringify(document), { mode: 0o600, flush: true });
    fs.renameSync(temp, file);
  } catch (error) {
    fs.rmSync(temp, { force: true });
    throw error;
  }
}

function readAssignmentIds(assignmentIds) {
  if (typeof assignmentIds !== "object" || Array.isArray(assignmentIds)) throw new Error();
  for (const [scope, ids] of Object.entries(assignmentIds)) {
    validScope(scope);
    if (!ids || typeof ids !== "object" || Array.isArray(ids)) throw new Error();
    for (const [provider, id] of Object.entries(ids)) if (!PROVIDERS.includes(provider) || !/^[a-f0-9-]{36}$/.test(id)) throw new Error();
  }
  return assignmentIds;
}

function readSaved(file) {
  let document;
  let saved;
  try {
    document = JSON.parse(fs.readFileSync(file, "utf8"));
    const parsed = withCurrentAccountProviders(document.pendingChatCancellations ?? document);
    if (
      !Array.isArray(parsed.accounts) ||
      !parsed.selected ||
      parsed.accounts.some((a) => !PROVIDERS.includes(a.provider) || !/^[a-f0-9-]{36}$/.test(a.id) || typeof a.label !== "string")
    )
      throw new Error();
    for (const provider of PROVIDERS) {
      const id = parsed.selected[provider] ?? "default";
      if (id !== "default" && !parsed.accounts.some((a) => a.provider === provider && a.id === id)) throw new Error();
    }
    const scopes = parsed.scopes ?? {};
    if (!scopes || typeof scopes !== "object" || Array.isArray(scopes)) throw new Error();
    for (const [key, choices] of Object.entries(scopes)) {
      validScope(key);
      if (!choices || typeof choices !== "object" || Array.isArray(choices)) throw new Error();
      for (const [provider, id] of Object.entries(choices))
        if (!PROVIDERS.includes(provider) || (id !== "default" && !/^[a-f0-9-]{36}$/.test(id))) throw new Error();
    }
    const labels = parsed.labels ?? {};
    if (!labels || typeof labels !== "object" || Array.isArray(labels)) throw new Error();
    for (const [provider, label] of Object.entries(labels)) if (!PROVIDERS.includes(provider) || !validLabel(label)) throw new Error();
    saved = {
      scopes,
      assignmentIds: readAssignmentIds(parsed.assignmentIds ?? {}),
      labels,
      cancellations: readCancellations(parsed.cancellations, validScope),
      accounts: parsed.accounts.map(({ id, provider, label }) => ({ id, provider, label })),
      selected: Object.fromEntries(PROVIDERS.map((provider) => [provider, parsed.selected[provider] ?? "default"])),
    };
  } catch (error) {
    if (error.code !== "ENOENT") throw new Error("Could not read saved accounts. Restore accounts/accounts.json before switching accounts.", { cause: error });
    return { scopes: {}, labels: {}, accounts: [], selected: Object.fromEntries(PROVIDERS.map((provider) => [provider, "default"])) };
  }
  if (!document.pendingChatCancellations && Object.keys(saved.cancellations).length) writeAccounts(file, saved);
  return saved;
}

const key = (provider, id) => `${provider}:${id}`;

function providerCheck(provider) {
  if (!PROVIDERS.includes(provider)) throw new Error("Unknown account provider.");
}

function removedAccount(provider, effectiveId) {
  return {
    id: effectiveId,
    provider: provider,
    label: "Removed account",
    state: "error",
    missing: true,
    message: "This assigned account was removed. Choose another account or use the computer default.",
  };
}

function createAccounts({
  dataDir,
  cli,
  ready = () => {},
  env = process.env,
  home = os.homedir(),
  inspect = inspectAccount,
  spawn = spawnCommand,
  changed = () => {},
  renamed = () => {},
  signInAntigravity: antigravitySignIn = signInAntigravity,
}) {
  const root = path.join(dataDir, "accounts");
  const file = path.join(root, "accounts.json");
  let saved = readSaved(file);
  const identities = new Map();
  const installed = new Map();
  const logins = new Map();
  const signIns = new Map();
  let checking = null;
  let closed = false;
  function account(provider, id) {
    providerCheck(provider);
    if (id === "default") return defaultAccount(saved, provider);
    const found = saved.accounts.find((a) => a.provider === provider && a.id === id);
    if (!found) throw new Error("Account not found. Refresh and try again.");
    return found;
  }
  const directory = (provider, id) => accountDirectory({ provider, id, root, home, env });
  let antigravityDefaultReady = false;
  function antigravityDefault() {
    const dir = directory("antigravity", "default");
    if (antigravityDefaultReady) return dir;
    preparePrivateDirectory(root);
    preparePrivateDirectory(dir);
    prepareAntigravityProfile(dir, { home });
    antigravityDefaultReady = true;
    return dir;
  }
  function environment(provider, id = saved.selected[provider]) {
    account(provider, id);
    if (provider === "antigravity") {
      // Every Antigravity Account, the default included, runs from its own profile with file token storage and
      const next = { ...env };
      for (const name of AMBIENT_ENV) delete next[name];
      next.GEMINI_HOME = id === "default" ? antigravityDefault() : directory(provider, id);
      next.AGY_ACP_FORCE_FILE_STORAGE = "1";
      return next;
    }
    if (id === "default") return defaultEnvironment(provider, env, root);
    const next = { ...env };
    for (const name of provider === "codex" ? CODEX_CREDENTIALS : CLAUDE_CREDENTIALS) next[name] = "";
    if (provider === "claude") next.CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST = "";
    next[provider === "codex" ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR"] = directory(provider, id);
    try {
      inheritMcp(provider, {
        sourceDir: directory(provider, "default"),
        targetDir: directory(provider, id),
        home,
        configDirSet: Boolean(env.CLAUDE_CONFIG_DIR),
      });
    } catch {}
    return next;
  }
  function persist(next) {
    writeAccounts(file, next);
    saved = next;
  }
  function snapshot() {
    return {
      providers: PROVIDERS.map((provider) => ({
        provider,
        selectedId: saved.selected[provider],
        ...(installed.has(provider) ? { installed: installed.get(provider) } : {}),
        accounts: [account(provider, "default"), ...saved.accounts.filter((a) => a.provider === provider)].map((a) => ({
          ...a,
          ...(identities.get(key(provider, a.id)) || { state: "unknown" }),
          ...(logins.has(key(provider, a.id)) ? signingIn(logins.get(key(provider, a.id))) : {}),
        })),
      })),
    };
  }
  async function check(provider, id, current = () => true) {
    const status = await cli(provider);
    const identity =
      status.problem || !status.command
        ? { state: "error", message: status.problem || "Install the provider CLI on your computer." }
        : await inspectWithProfile(provider, status.command, () => environment(provider, id), inspect);
    if (current()) identities.set(key(provider, id), identity);
    return identity;
  }
  async function list(refresh = false) {
    await ready();
    await Promise.all(
      PROVIDERS.map(async (provider) => {
        const available = Boolean((await cli(provider)).command);
        if (installed.get(provider) === false && available) refresh = true;
        installed.set(provider, available);
      }),
    );
    if (refresh && checking) await checking;
    const full = refresh === true || !identities.size;
    if (full || refresh === "terminal") {
      checking ??= Promise.all(
        PROVIDERS.filter((provider) => installed.get(provider)).flatMap((provider) =>
          [account(provider, "default"), ...(full ? saved.accounts.filter((a) => a.provider === provider) : [])]
            .filter((a) => !logins.has(key(provider, a.id)))
            .map(async (a) => {
              const k = key(provider, a.id);
              const previous = identities.get(k);
              const signIn = signIns.get(k);
              const current = () => signIns.get(k) === signIn;
              const next = await check(provider, a.id, current);
              if (previous && current() && !sameIdentity(previous, next)) changed(provider);
            }),
        ),
      ).finally(() => {
        checking = null;
      });
      await checking;
    }
    return snapshot();
  }
  function selected(provider, scope) {
    providerCheck(provider);
    return (scope ? saved.scopes[validScope(scope)]?.[provider] : undefined) ?? saved.selected[provider];
  }
  function scopeSnapshot(scope) {
    validScope(scope);
    return {
      scopeKey: scope,
      providers: snapshot()
        .providers.filter((group) => group.installed !== false)
        .map((group) => {
          const accountId = saved.scopes[scope]?.[group.provider] ?? null;
          const effectiveId = selected(group.provider, scope);
          const entries = [...group.accounts];
          if (!entries.some((a) => a.id === effectiveId)) entries.push(removedAccount(group.provider, effectiveId));
          return { provider: group.provider, accountId, effectiveId, defaultId: group.selectedId, accounts: entries };
        }),
    };
  }
  async function scope(key, refresh = false) {
    validScope(key);
    await list(refresh);
    return scopeSnapshot(key);
  }
  function validateAssignment(scope, provider, id) {
    validScope(scope);
    providerCheck(provider);
    if (id !== null) assertReady(provider, id);
  }
  function assertReady(provider, id) {
    account(provider, id);
    if (logins.has(key(provider, id))) throw new Error("Finish signing in before using this account.");
    if (identities.get(key(provider, id))?.state !== "ready") throw new Error("Sign in to this account, then refresh before using it.");
  }
  function assign(scope, provider, id, targets = []) {
    validateAssignment(scope, provider, id);
    persist(withCancellations(withAssignment(saved, scope, provider, id), scope, targets));
    changed(provider);
    return scopeSnapshot(scope);
  }
  function select(provider, id) {
    assertReady(provider, id);
    persist({ ...saved, selected: { ...saved.selected, [provider]: id } });
    changed(provider);
    return snapshot();
  }
  async function add(provider, label) {
    providerCheck(provider);
    if (SIGN_IN_ELSEWHERE[provider]) throw new Error(SIGN_IN_ELSEWHERE[provider]);
    if (!validLabel(label)) throw new Error(LABEL_ERROR);
    if (logins.size) throw new Error("Finish or cancel the current sign-in first.");
    if (saved.accounts.length >= 20) throw new Error("You can save up to 20 accounts.");
    await ready();
    const status = await cli(provider);
    if (status.problem || !status.command) throw new Error(status.problem || "Install the provider CLI first.");
    const a = { id: randomUUID(), provider, label: label.trim() };
    preparePrivateDirectory(root);
    const target = directory(provider, a.id);
    preparePrivateDirectory(target);
    if (provider === "antigravity") {
      prepareAntigravityProfile(target, { home, history: antigravityDefault() });
      persist({ ...saved, accounts: [...saved.accounts, a] });
      return login(provider, a.id);
    }
    const source = directory(provider, "default");
    const folders =
      provider === "codex"
        ? ["sessions", "archived_sessions", "skills", "rules", "plugins", "generated_images"]
        : ["projects", "skills", "commands", "agents", "plugins"];
    for (const name of folders) {
      const original = path.join(source, name);
      fs.mkdirSync(original, { recursive: true });
      fs.symlinkSync(original, path.join(target, name), process.platform === "win32" ? "junction" : "dir");
    }
    const config = provider === "codex" ? "config.toml" : "settings.json";
    try {
      fs.copyFileSync(path.join(source, config), path.join(target, config));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (provider === "claude") scrubClaudeSettings(path.join(target, config));
    if (provider === "codex") {
      const configFile = path.join(target, config);
      let body = "";
      try {
        body = fs.readFileSync(configFile, "utf8");
      } catch {}
      const at = body.search(/^\s*\[/m);
      const split = at < 0 ? body.length : at;
      const head = body.slice(0, split).replace(/^\s*cli_auth_credentials_store\s*=.*\n?/gm, "");
      fs.writeFileSync(
        configFile,
        `${/^\s*sqlite_home\s*=/m.test(head) ? "" : `sqlite_home = ${JSON.stringify(source)}\n`}cli_auth_credentials_store = "file"\n${head}${body.slice(split)}`,
        { mode: 0o600 },
      );
    }
    const instructions = provider === "codex" ? "AGENTS.md" : "CLAUDE.md";
    try {
      fs.copyFileSync(path.join(source, instructions), path.join(target, instructions));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    persist({ ...saved, accounts: [...saved.accounts, a] });
    return login(provider, a.id);
  }
  async function login(provider, id) {
    account(provider, id);
    if (SIGN_IN_ELSEWHERE[provider]) throw new Error(SIGN_IN_ELSEWHERE[provider]);
    if (closed) throw new Error("Account manager is closing.");
    if (logins.size) throw new Error("Finish or cancel the current sign-in first.");
    // Antigravity's default profile belongs to Milagre, so it signs in here. Other defaults belong to the terminal:
    if (id === "default" && provider !== "antigravity") {
      const identity = identities.get(key(provider, id)) ?? (await check(provider, id));
      if (identity.state === "ready") throw new Error("Use Add account to sign in without replacing your connected CLI account.");
    }
    const status = await cli(provider);
    if (status.problem || !status.command) throw new Error(status.problem || "Install the provider CLI first.");
    const k = key(provider, id);
    let flow = null;
    let entry;
    if (provider === "antigravity") {
      flow = antigravitySignIn({ command: status.command, args: status.args, harness: status.harness, env: environment(provider, id) });
      entry = signInEntry(() => flow.cancel());
    } else entry = spawnCliSignIn(spawn, { provider, command: status.command, env: environment(provider, id), home }, (...result) => void finish(...result));
    logins.set(k, entry);
    signIns.set(k, (signIns.get(k) ?? 0) + 1);
    async function finish(success, failure) {
      if (logins.get(k) !== entry) return;
      clearTimeout(entry.timer);
      try {
        if (success) {
          const result = await check(provider, id, () => logins.get(k) === entry);
          if (logins.get(k) === entry && result.state === "ready" && !closed) changed(provider);
        } else
          identities.set(
            k,
            failure?.subscription
              ? { state: "error", message: SUBSCRIPTION_MESSAGE }
              : { state: "signed-out", message: failure?.cliMessage ? text(failure.cliMessage) : "Sign-in did not finish. Try again." },
          );
      } catch {
        if (logins.get(k) === entry) identities.set(k, { state: "error", message: "Could not check this account. Try Refresh." });
      } finally {
        if (logins.get(k) === entry) logins.delete(k);
        entry.settle();
      }
    }
    flow?.done.then(
      () => finish(true),
      (error) => finish(false, error),
    );
    entry.timer = setTimeout(() => {
      cancel(provider, id);
    }, 5 * 60_000);
    entry.timer.unref?.();
    return snapshot();
  }
  function cancel(provider, id) {
    account(provider, id);
    const k = key(provider, id);
    const entry = logins.get(k);
    if (entry) {
      clearTimeout(entry.timer);
      logins.delete(k);
      entry.stop();
      entry.settle();
    }
    identities.set(k, { state: "signed-out", message: "Sign-in cancelled. You can try again." });
    return snapshot();
  }
  async function code(provider, id, entered) {
    account(provider, id);
    await sendSignInCode(logins.get(key(provider, id)), entered);
    return snapshot();
  }
  function rename(provider, id, label) {
    account(provider, id);
    persist(withLabel(saved, provider, id, label));
    renamed(provider);
    return snapshot();
  }
  function remove(provider, id) {
    account(provider, id);
    if (id === "default") throw new Error("The connected CLI account cannot be removed here.");
    const wasSelected = saved.selected[provider] === id;
    cancel(provider, id);
    persist({
      ...saved,
      accounts: saved.accounts.filter((a) => a.id !== id),
      selected: wasSelected ? { ...saved.selected, [provider]: "default" } : saved.selected,
    });
    identities.delete(key(provider, id));
    changed(provider);
    return snapshot();
  }
  return {
    list,
    snapshot,
    select,
    add,
    login,
    cancel,
    code,
    remove,
    rename,
    environment,
    directory,
    selected,
    assignmentId: (scope, provider) => saved.assignmentIds?.[scope]?.[provider],
    scope,
    validateAssignment,
    cancellations: () => saved.cancellations ?? {},
    acknowledgeCancellations(scope) {
      const { [scope]: _completed, ...cancellations } = saved.cancellations;
      persist({ ...saved, cancellations });
    },
    assign,
    close() {
      closed = true;
      for (const k of Array.from(logins.keys())) cancel(...k.split(":"));
    },
  };
}

module.exports = { createAccounts, inspectAccount, readSavedAccounts: readSaved };
