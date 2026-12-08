// @ts-check
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { createDecipheriv, pbkdf2Sync } = require("node:crypto");

const CHROME_EPOCH_SECONDS = 11644473600;
const MAC_EPOCH_SECONDS = 978307200;
const SAME_SITE = { "-1": "unspecified", 0: "no_restriction", 1: "lax", 2: "strict" };
/** A cookie's SameSite as Chromium takes it: None only on a secure cookie, which is the only place a browser keeps it. */
const sameSite = (value, secure) => (value === "no_restriction" && !secure ? "unspecified" : (value ?? "unspecified"));
const FULL_DISK_ACCESS = "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles";
const FILES_AND_FOLDERS = "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders";

/** An error the import dialog shows as is, with `code` saying which System Settings pane fixes it, if any. */
const importError = (code, message, settingsUrl) => Object.assign(new Error(message), { code, ...(settingsUrl ? { settingsUrl } : {}) });
const denied = (error) => ["EPERM", "EACCES"].includes(/** @type {any} */ (error)?.code);
const accessBlocked = (browser) =>
  importError(
    "access-blocked",
    `macOS blocked Milagre from reading ${browser}'s data. In System Settings, open Privacy & Security, then Files & Folders, and turn on ${browser} under Milagre. Then try again.`,
    FILES_AND_FOLDERS,
  );

/** The Chromium browsers whose cookies Milagre can read on a Mac: where their profiles live and their Keychain item. */
const CHROMIUM_MAC = [
  { id: "chrome", app: "Google Chrome.app", name: "Google Chrome", dir: "Google/Chrome", keychain: ["Chrome Safe Storage", "Chrome"] },
  { id: "arc", app: "Arc.app", name: "Arc", dir: "Arc/User Data", keychain: ["Arc Safe Storage", "Arc"] },
  { id: "brave", app: "Brave Browser.app", name: "Brave", dir: "BraveSoftware/Brave-Browser", keychain: ["Brave Safe Storage", "Brave"] },
  { id: "edge", app: "Microsoft Edge.app", name: "Microsoft Edge", dir: "Microsoft Edge", keychain: ["Microsoft Edge Safe Storage", "Microsoft Edge"] },
  { id: "vivaldi", app: "Vivaldi.app", name: "Vivaldi", dir: "Vivaldi", keychain: ["Vivaldi Safe Storage", "Vivaldi"] },
  { id: "chromium", app: "Chromium.app", name: "Chromium", dir: "Chromium", keychain: ["Chromium Safe Storage", "Chromium"] },
];

/** The site a cookie belongs to: its registrable domain by the Public Suffix List (bbc.co.uk, octo.github.io), or the host. */
function siteOf(host) {
  const name = String(host).replace(/^\./, "").toLowerCase();
  return require("tldts").getDomain(name, { allowPrivateDomains: true }) ?? name;
}

/** A Chromium expiry, microseconds since 1601, in Unix seconds; 0 for a session cookie. */
const chromiumExpiry = (value) => (Number(value) ? Number(value) / 1e6 - CHROME_EPOCH_SECONDS : 0);

const isV10 = (encrypted) =>
  Buffer.from(encrypted ?? [])
    .subarray(0, 3)
    .toString() === "v10";

/** A Chromium cookie value: plain, or `v10` AES-128-CBC under the browser's Keychain key, with the host hash newer databases prepend. */
function decryptChromium(encrypted, key, dbVersion) {
  if (!encrypted?.length) return null;
  if (!isV10(encrypted)) return null;
  const decipher = createDecipheriv("aes-128-cbc", key, Buffer.alloc(16, 0x20));
  const plain = Buffer.concat([decipher.update(encrypted.subarray(3)), decipher.final()]);
  return (dbVersion >= 24 ? plain.subarray(32) : plain).toString("utf8");
}

/**
 * A Chromium cookie value on Windows: `v10` AES-256-GCM under the key `Local State` keeps wrapped with DPAPI, with the
 * host hash newer databases prepend. `v20` cookies use App-Bound Encryption, whose key sits behind an elevated COM
 * service Milagre can't reach, so they return null and count as failed.
 */
function decryptChromiumGcm(encrypted, key, dbVersion) {
  if (!encrypted?.length || !key || !isV10(encrypted)) return null;
  const decipher = createDecipheriv("aes-256-gcm", key, encrypted.subarray(3, 15));
  decipher.setAuthTag(encrypted.subarray(encrypted.length - 16));
  const plain = Buffer.concat([decipher.update(encrypted.subarray(15, encrypted.length - 16)), decipher.final()]);
  return (dbVersion >= 24 ? plain.subarray(32) : plain).toString("utf8");
}

/** The AES-256 key Chrome on Windows keeps in `Local State`, base64 and prefixed "DPAPI", unwrapped for the current user. */
async function dpapiKey(source, run) {
  if (!source.encryptedKey) return null;
  const wrapped = Buffer.from(source.encryptedKey, "base64");
  if (wrapped.subarray(0, 5).toString("latin1") !== "DPAPI") return null;
  const blob = wrapped.subarray(5).toString("base64");
  const script =
    "Add-Type -AssemblyName System.Security; " +
    `[Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String('${blob}'),$null,'CurrentUser'))`;
  try {
    const key = Buffer.from((await run("powershell", ["-NoProfile", "-NonInteractive", "-Command", script])).trim(), "base64");
    if (key.length === 32) return key;
  } catch {}
  throw importError("key-unavailable", `Couldn't unlock ${source.browser}'s cookies on this computer. Open ${source.browser} once, then try again.`);
}

/** Where Firefox keeps its profiles on this platform, or null where Milagre doesn't read it. */
function firefoxRoot(platform, home, appData) {
  if (platform === "darwin") return path.join(home, "Library", "Application Support", "Firefox", "Profiles");
  if (platform === "linux") return path.join(home, ".mozilla", "firefox");
  if (platform === "win32") return path.join(appData, "Mozilla", "Firefox", "Profiles");
  return null;
}

/** Firefox's profiles on this platform, each with the platform its errors are explained for. */
async function firefoxSources(platform, home, appData) {
  const root = firefoxRoot(platform, home, appData);
  if (!root) return [];
  const sources = [];
  for (const dir of await fs.readdir(root).catch(() => [])) {
    const file = path.join(root, dir, "cookies.sqlite");
    if (await exists(file))
      sources.push({ id: `firefox:${dir}`, app: "Firefox.app", browser: "Firefox", profile: dir.replace(/^[^.]+\./, ""), kind: "firefox", os: platform, file });
  }
  return sources;
}

/** Google Chrome's profiles on Windows, under `%LOCALAPPDATA%\Google\Chrome\User Data`, each with the DPAPI-wrapped key. */
async function chromeWindowsSources(localAppData) {
  const root = path.join(localAppData, "Google", "Chrome", "User Data");
  /** @type {any} */
  const state = await fs
    .readFile(path.join(root, "Local State"), "utf8")
    .then(JSON.parse)
    .catch(() => null);
  const sources = [];
  for (const [dir, info] of Object.entries(state?.profile?.info_cache ?? {})) {
    const cookies = [path.join(root, dir, "Network", "Cookies"), path.join(root, dir, "Cookies")];
    const file = (await exists(cookies[0])) ? cookies[0] : (await exists(cookies[1])) ? cookies[1] : null;
    if (file)
      sources.push({
        id: `chrome:${dir}`,
        app: "chrome.exe",
        browser: "Google Chrome",
        profile: String(/** @type {any} */ (info)?.name ?? dir),
        kind: "chromium",
        os: "win32",
        file,
        encryptedKey: state?.os_crypt?.encrypted_key ?? null,
        current: state?.profile?.last_used === dir,
      });
  }
  return sources;
}

const chromiumKey = (password) => pbkdf2Sync(password, "saltysalt", 1003, 16, "sha1");

/** Safari's Cookies.binarycookies: pages of cookies, each with its domain, name, path, value, flags and expiry. */
function parseBinaryCookies(buffer) {
  if (buffer.subarray(0, 4).toString() !== "cook") throw new Error("This isn't a Safari cookie file.");
  const pages = buffer.readUInt32BE(4);
  const sizes = Array.from({ length: pages }, (_, index) => buffer.readUInt32BE(8 + index * 4));
  const cookies = [];
  let offset = 8 + pages * 4;
  for (const size of sizes) {
    const page = buffer.subarray(offset, offset + size);
    offset += size;
    const count = page.readUInt32LE(4);
    for (let index = 0; index < count; index++) {
      const start = page.readUInt32LE(8 + index * 4);
      const cookie = page.subarray(start, start + page.readUInt32LE(start));
      const text = (at) => {
        const from = cookie.readUInt32LE(at);
        return cookie.subarray(from, cookie.indexOf(0, from)).toString("utf8");
      };
      const flags = cookie.readUInt32LE(8);
      const expires = cookie.readDoubleLE(40) + MAC_EPOCH_SECONDS;
      cookies.push({
        host: text(16),
        name: text(20),
        path: text(24),
        value: text(28),
        secure: (flags & 1) === 1,
        httpOnly: (flags & 4) === 4,
        expires,
        sameSite: "unspecified",
      });
    }
  }
  return cookies;
}

const COPY_PREFIX = "milagre-cookies-";

/** Removes private copies an earlier run left when it stopped mid-read: they hold a whole profile's cookies. */
async function cleanAbandonedCopies(now = Date.now) {
  const dir = os.tmpdir();
  for (const name of await fs.readdir(dir).catch(() => [])) {
    if (!name.startsWith(COPY_PREFIX)) continue;
    const stat = await fs.stat(path.join(dir, name)).catch(() => null);
    if (stat && now() - stat.mtimeMs > 10 * 60 * 1000) await fs.rm(path.join(dir, name), { recursive: true, force: true }).catch(() => {});
  }
}

/** Reads a browser's cookie database from a private copy, since the browser may hold it open; `version` is its schema's. */
async function sqlite(file, query) {
  const { DatabaseSync } = require("node:sqlite");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), COPY_PREFIX));
  try {
    await fs.chmod(dir, 0o700);
    const copy = path.join(dir, "cookies.db");
    const marked = (error) => (denied(error) ? Object.assign(error, { blocked: true }) : error);
    await fs.copyFile(file, copy).catch((error) => {
      throw marked(error);
    });
    await fs.copyFile(`${file}-wal`, `${copy}-wal`).catch((error) => {
      if (error?.code !== "ENOENT") throw marked(error);
    });
    await fs.copyFile(`${file}-shm`, `${copy}-shm`).catch(() => {});
    const db = new DatabaseSync(copy, { readOnly: true });
    try {
      let version = 0;
      try {
        version = Number(db.prepare("SELECT value FROM meta WHERE key = 'version'").get()?.value ?? 0);
      } catch {}
      const statement = db.prepare(query);
      statement.setReadBigInts(true);
      return { rows: statement.all(), version };
    } finally {
      db.close();
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

const execText = (command, args) =>
  new Promise((resolve, reject) => execFile(command, args, { timeout: 60_000 }, (error, stdout) => (error ? reject(error) : resolve(String(stdout).trim()))));

const exists = (file) =>
  fs.access(file).then(
    () => true,
    () => false,
  );

async function readSafari(source) {
  try {
    return parseBinaryCookies(await fs.readFile(source.file));
  } catch (error) {
    if (/** @type {any} */ (error).code === "EPERM" || /** @type {any} */ (error).code === "EACCES")
      throw importError(
        "full-disk-access",
        "Safari keeps its cookies behind Full Disk Access. In System Settings, open Privacy & Security, then Full Disk Access, and turn on Milagre. Then try again.",
        FULL_DISK_ACCESS,
      );
    if (/** @type {any} */ (error).code === "ENOENT") return [];
    throw error;
  }
}

/** The Keychain password that unlocks a Chromium browser's cookies; the person may have to allow it first. */
/** @param {(command: string, args: string[]) => Promise<string>} security */
async function keychainKey(source, security) {
  try {
    return chromiumKey(await security("security", ["find-generic-password", "-w", "-s", source.keychain[0], "-a", source.keychain[1]]));
  } catch (error) {
    if (/could not be found/i.test(String(/** @type {any} */ (error)?.message)))
      throw importError(
        "keychain-missing",
        `Couldn't find ${source.browser}'s Safe Storage key in your Keychain. Open ${source.browser} once, then try again.`,
      );
    throw importError(
      "keychain-denied",
      `Nothing was imported because macOS didn't unlock ${source.browser}'s cookies. Try again, enter your Mac login password and choose Allow.`,
    );
  }
}

/** A browser's cookie database, or why it can't be read: macOS keeping Milagre out, or the browser holding it. */
async function readDatabase(source, query) {
  try {
    return await sqlite(source.file, query);
  } catch (error) {
    if (/** @type {any} */ (error)?.blocked && source.os !== "win32") throw accessBlocked(source.browser);
    throw importError("read-failed", `Couldn't read ${source.browser}'s cookies. Quit ${source.browser} and try again.`);
  }
}

async function readChromium(source, security, alive) {
  const read = await readDatabase(source, "SELECT * FROM cookies");
  const rows = /** @type {any[]} */ (read.rows)
    .filter((row) => !row.top_frame_site_key && !Number(row.has_cross_site_ancestor ?? 0))
    .filter((row) => alive(chromiumExpiry(row.expires_utc)));
  const windows = source.os === "win32";
  const encrypted = (row) => !row.value && isV10(row.encrypted_value);
  const key = rows.some(encrypted) ? await (windows ? dpapiKey(source, security) : keychainKey(source, security)) : null;
  const decrypt = windows ? decryptChromiumGcm : decryptChromium;
  const valueOf = (row) => {
    if (row.value) return row.value;
    try {
      return key ? decrypt(Buffer.from(row.encrypted_value), key, read.version) : null;
    } catch {
      return null;
    }
  };
  return rows.map((row) => ({
    host: row.host_key,
    name: row.name,
    path: row.path || "/",
    value: valueOf(row),
    secure: Boolean(row.is_secure),
    httpOnly: Boolean(row.is_httponly),
    expires: chromiumExpiry(row.expires_utc),
    sameSite: sameSite(SAME_SITE[/** @type {"-1" | 0 | 1 | 2} */ (row.samesite)], Boolean(row.is_secure)),
  }));
}

async function readFirefox(source) {
  const rows = /** @type {any[]} */ ((await readDatabase(source, "SELECT * FROM moz_cookies")).rows).filter((row) => !row.originAttributes);
  return rows.map((row) => ({
    host: row.host,
    name: row.name,
    path: row.path || "/",
    value: row.value,
    secure: Boolean(row.isSecure),
    httpOnly: Boolean(row.isHttpOnly),
    expires: Number(row.expiry) > 1e12 ? Number(row.expiry) / 1000 : Number(row.expiry),
    sameSite: sameSite({ 0: "no_restriction", 1: "lax", 2: "strict" }[/** @type {0 | 1 | 2} */ (row.sameSite)], Boolean(row.isSecure)),
  }));
}

/** Every cookie of a profile that hasn't expired, with its value, or null where it can't be decrypted. */
async function readCookies(source, security, now) {
  const alive = (expires) => !expires || expires * 1000 > now();
  const cookies =
    source.kind === "safari" ? await readSafari(source) : source.kind === "firefox" ? await readFirefox(source) : await readChromium(source, security, alive);
  return cookies.filter((cookie) => alive(cookie.expires));
}

/**
 * Brings the sign-ins of a browser profile on this computer into the Browser panel's own session, so agents can use
 * them too. The cookies are read and decrypted here, in the desktop app, set straight into the panel's session and
 * never sent anywhere else; they don't sync.
 * @param {{
 *   session: () => Electron.Session;
 *   home?: string;
 *   platform?: NodeJS.Platform;
 *   run?: (command: string, args: string[]) => Promise<string>;
 *   dataDir: string;
 *   now?: () => number;
 *   appIcon?: (appPath: string) => Promise<string | null>;
 *   localAppData?: string;
 *   appData?: string;
 * }} options
 */
function createSessionImport({
  session,
  home = os.homedir(),
  platform = process.platform,
  run = execText,
  dataDir,
  now = Date.now,
  appIcon = async () => null,
  localAppData = process.env.LOCALAPPDATA ?? path.join(home, "AppData", "Local"),
  appData = process.env.APPDATA ?? path.join(home, "AppData", "Roaming"),
}) {
  const support = platform === "darwin" ? path.join(home, "Library", "Application Support") : null;
  const logFile = path.join(dataDir, "browser-imported-sites.json");

  async function chromiumSources() {
    if (platform === "win32") return chromeWindowsSources(localAppData);
    if (!support) return [];
    const sources = [];
    for (const browser of CHROMIUM_MAC) {
      const root = path.join(support, browser.dir);
      /** @type {any} */
      let state = null;
      try {
        state = JSON.parse(await fs.readFile(path.join(root, "Local State"), "utf8"));
      } catch (error) {
        if (denied(error))
          sources.push({
            id: browser.id,
            app: browser.app,
            browser: browser.name,
            profile: "",
            kind: "chromium",
            file: path.join(root, "Local State"),
            keychain: browser.keychain,
            blocked: true,
          });
        continue;
      }
      for (const [dir, info] of Object.entries(state?.profile?.info_cache ?? {})) {
        const cookies = [path.join(root, dir, "Network", "Cookies"), path.join(root, dir, "Cookies")];
        const file = (await exists(cookies[0])) ? cookies[0] : (await exists(cookies[1])) ? cookies[1] : null;
        if (file)
          sources.push({
            id: `${browser.id}:${dir}`,
            app: browser.app,
            browser: browser.name,
            profile: String(/** @type {any} */ (info)?.name ?? dir),
            kind: "chromium",
            file,
            keychain: browser.keychain,
            prompt: "keychain",
            current: state?.profile?.last_used === dir,
          });
      }
    }
    return sources;
  }

  function safariSource() {
    if (platform !== "darwin") return [];
    return [
      {
        id: "safari:default",
        app: "Safari.app",
        browser: "Safari",
        profile: "Safari",
        kind: "safari",
        file: path.join(home, "Library", "Containers", "com.apple.Safari", "Data", "Library", "Cookies", "Cookies.binarycookies"),
      },
    ];
  }

  /** Where a browser's app is installed, for its icon. */
  const appPathOf = async (app) => {
    for (const dir of ["/Applications", path.join(home, "Applications"), "/System/Applications", "/System/Volumes/Preboot/Cryptexes/App/System/Applications"])
      if (await exists(path.join(dir, app))) return path.join(dir, app);
    return null;
  };

  /** When a profile's cookies last changed, its write-ahead log included: the profile used last is the newest. */
  const changedAt = async (file) => {
    if (!file) return 0;
    const times = await Promise.all(
      [file, `${file}-wal`].map((name) =>
        fs.stat(name).then(
          (stat) => stat.mtimeMs,
          () => 0,
        ),
      ),
    );
    return Math.max(...times);
  };

  /** Every profile, the one used last first: by when its cookies changed, then the profile its browser opens with. */
  async function sources() {
    const found = [...(await chromiumSources()), ...(await firefoxSources(platform, home, appData)), ...safariSource()];
    const times = new Map(await Promise.all(found.map(async (source) => /** @type {const} */ ([source.id, await changedAt(source.file)]))));
    return found
      .map((source, index) => ({ source, index }))
      .sort(
        (a, b) =>
          (times.get(b.source.id) ?? 0) - (times.get(a.source.id) ?? 0) ||
          Number(Boolean(b.source.current)) - Number(Boolean(a.source.current)) ||
          a.index - b.index,
      )
      .map(({ source }) => source);
  }

  async function find(id) {
    const source = (await sources()).find((item) => item.id === id);
    if (!source) throw importError("missing", "That browser profile isn't on this computer anymore.");
    if (source.blocked) throw accessBlocked(source.browser);
    return source;
  }

  const writeLog = async (entries) => {
    await fs.mkdir(dataDir, { recursive: true });
    await fs.writeFile(logFile, JSON.stringify(entries), { mode: 0o600 });
  };
  void cleanAbandonedCopies(now);
  let queue = Promise.resolve();
  /** @template T @param {() => Promise<T>} fn @returns {Promise<T>} */
  const exclusive = (fn) => {
    const run = queue.then(fn, fn);
    queue = run.then(
      () => {},
      () => {},
    );
    return run;
  };

  /** @returns {Promise<ImportedProfile[]>} */
  async function log() {
    const entries = await fs.readFile(logFile, "utf8").then(
      (text) => JSON.parse(text),
      () => [],
    );
    /** @type {Map<string, ImportedProfile>} */
    const byProfile = new Map();
    const owned = new Set();
    for (const entry of Array.isArray(entries) ? entries : []) {
      if (typeof entry?.from !== "string") continue;
      const listed = Array.isArray(entry.sites) ? entry.sites : typeof entry.site === "string" ? [entry.site] : [];
      const sites = listed.filter((site) => typeof site === "string" && !owned.has(site));
      sites.forEach((site) => owned.add(site));
      const known = byProfile.get(entry.from);
      if (known) known.sites.push(...sites);
      else byProfile.set(entry.from, { from: entry.from, at: Number(entry.at) || 0, sites });
    }
    return [...byProfile.values()].filter((entry) => entry.sites.length);
  }

  return {
    /** The browser profiles on this computer, the one used last first, without anything read from them. */
    async sources() {
      const icons = new Map();
      const iconOf = (app) => {
        if (!icons.has(app))
          icons.set(
            app,
            appPathOf(app).then((found) => (found ? appIcon(found).catch(() => null) : null)),
          );
        return icons.get(app);
      };
      return Promise.all(
        (await sources()).map(async ({ id, app, browser, profile, kind, blocked, prompt }, index) => ({
          id,
          browser,
          profile,
          kind,
          ...(prompt ? { prompt } : {}),
          lastUsed: index === 0,
          icon: await iconOf(app),
          ...(blocked ? { blocked: true } : {}),
        })),
      );
    },
    /**
     * Copies every sign-in of a profile into the Browser panel's session.
     * @param {{ source: string }} request
     */
    import(request) {
      return exclusive(() => importProfile(request));
    },
    /**
     * The profiles brought in so far, newest first: from where, when and which sites, never a value. A site belongs to
     * the import that last wrote it, and keeps belonging to its profile's row after a later import of that profile
     * misses it, so Sign out still reaches every cookie the row brought in and none another row owns.
     */
    imported: log,
    /** Signs the Browser panel out of the sites one import brought in and forgets it. @param {string} from */
    forget(from) {
      return exclusive(() => forgetProfile(from));
    },
    /**
     * Runs `fn` once no import or Sign out is under way, and keeps the next waiting until it ends, so a Sign out can't
     * land while an import waits on the Keychain and be undone by it, and two imports can't lose each other's sites.
     * @template T @param {() => Promise<T>} fn @returns {Promise<T>}
     */
    exclusive,
    /** Every sign-in in the Browser panel's session was cleared: nothing imported is left. Call it inside `exclusive`. */
    async cleared() {
      await writeLog([]);
    },
  };

  /** @param {{ source: string }} request */
  async function importProfile({ source: id }) {
    const source = await find(String(id));
    const cookies = await readCookies(source, run, now);
    const target = session();
    const from = `${source.browser} · ${source.profile}`;
    const incoming = new Set(cookies.filter((cookie) => cookie.value !== null).map((cookie) => siteOf(cookie.host)));
    const taken = (await log()).filter((entry) => entry.from !== from).flatMap((entry) => entry.sites);
    const replaced = new Set(taken.filter((site) => incoming.has(site)));
    const earlier = replaced.size ? (await target.cookies.get({})).filter((cookie) => replaced.has(siteOf(cookie.domain ?? ""))) : [];
    await removeSites(target, replaced);
    const sites = new Set();
    let imported = 0;
    let failed = 0;
    for (const cookie of cookies) {
      if (cookie.value === null) {
        failed++;
        continue;
      }
      const host = cookie.host.replace(/^\./, "");
      try {
        await target.cookies.set({
          url: `${cookie.secure ? "https" : "http"}://${host}${cookie.path}`,
          name: cookie.name,
          value: cookie.value,
          ...(cookie.host.startsWith(".") ? { domain: cookie.host } : {}),
          path: cookie.path,
          secure: cookie.secure,
          httpOnly: cookie.httpOnly,
          ...(cookie.expires ? { expirationDate: cookie.expires } : {}),
          sameSite: /** @type {any} */ (cookie.sameSite),
        });
        imported++;
        sites.add(siteOf(cookie.host));
      } catch {
        failed++;
      }
    }
    const lost = await putBack(
      target,
      earlier.filter((cookie) => !sites.has(siteOf(cookie.domain ?? ""))),
    );
    await target.cookies.flushStore().catch(() => {});
    if (sites.size) {
      const entries = await log();
      const earlier = entries.find((entry) => entry.from === from)?.sites ?? [];
      const others = entries
        .filter((entry) => entry.from !== from)
        .map((entry) => ({ ...entry, sites: entry.sites.filter((site) => !sites.has(site)) }))
        .filter((entry) => entry.sites.length);
      await writeLog([{ from, at: now(), sites: [...new Set([...earlier, ...sites])].sort() }, ...others]);
    }
    return { from, sites: sites.size, imported, failed, ...(lost.size ? { warning: notPutBack(from, lost) } : {}) };
  }

  /** @param {string} from */
  async function forgetProfile(from) {
    const entries = await log();
    const sites = new Set(entries.find((entry) => entry.from === from)?.sites ?? []);
    await removeSites(session(), sites, from);
    const kept = entries
      .filter((entry) => entry.from !== from)
      .map((entry) => ({ ...entry, sites: entry.sites.filter((site) => !sites.has(site)) }))
      .filter((entry) => entry.sites.length);
    await writeLog(kept);
    return { forgotten: true };
  }
}

/**
 * Signs the Browser panel out of every cookie of these sites, whoever wrote it. An import clears the sites it takes from
 * another profile this way, so none of that profile's cookies outlive the row that could sign them out.
 * @param {Electron.Session} target @param {Set<string>} sites @param {string} [from]
 */
async function removeSites(target, sites, from) {
  if (!sites.size) return;
  for (const cookie of await target.cookies.get({})) {
    if (!sites.has(siteOf(cookie.domain ?? ""))) continue;
    const host = String(cookie.domain ?? "").replace(/^\./, "");
    await target.cookies.remove(`${cookie.secure ? "https" : "http"}://${host}${cookie.path ?? "/"}`, cookie.name);
  }
  if ((await target.cookies.get({})).some((cookie) => sites.has(siteOf(cookie.domain ?? ""))))
    throw new Error(from ? `Some sign-ins from ${from} couldn't be removed. Try again.` : "Some earlier sign-ins couldn't be replaced. Try again.");
  await target.cookies.flushStore().catch(() => {});
}

/**
 * A cookie read from the session, as `cookies.set` takes it back: an import that stores nothing for a site it took
 * puts the site's earlier sign-in back, so that site stays signed in and on its earlier row.
 * @param {Electron.Cookie} cookie @returns {Electron.CookiesSetDetails}
 */
function restorable(cookie) {
  const host = String(cookie.domain ?? "").replace(/^\./, "");
  return {
    url: `${cookie.secure ? "https" : "http"}://${host}${cookie.path ?? "/"}`,
    name: cookie.name,
    value: cookie.value,
    ...(cookie.hostOnly === false || String(cookie.domain ?? "").startsWith(".") ? { domain: cookie.domain } : {}),
    path: cookie.path,
    secure: cookie.secure,
    httpOnly: cookie.httpOnly,
    ...(cookie.expirationDate ? { expirationDate: cookie.expirationDate } : {}),
    sameSite: cookie.sameSite,
  };
}

/**
 * Puts back the earlier sign-ins of sites an import took and stored nothing for, and names the sites it couldn't.
 * @param {Electron.Session} target @param {Electron.Cookie[]} cookies @returns {Promise<Set<string>>}
 */
async function putBack(target, cookies) {
  const lost = new Set();
  for (const cookie of cookies) await target.cookies.set(restorable(cookie)).catch(() => lost.add(siteOf(cookie.domain ?? "")));
  return lost;
}

/** @param {string} from @param {Set<string>} lost */
const notPutBack = (from, lost) =>
  `${from} couldn't replace the sign-in to ${[...lost].sort().join(", ")}, and the earlier one couldn't be put back. Sign in to it again in the Browser panel.`;

/** @typedef {{ from: string; at: number; sites: string[] }} ImportedProfile */

/**
 * The window's side of importing sign-ins. Reading a browser and importing go only through the window's own channel,
 * so only the person can start them; an agent's `milagre desktop` command can't. The list of imported profiles and their
 * sites, which holds no value, is shared so the host can show it on the phone.
 * @param {{ window: Pick<Electron.IpcMain, "handle">; shared: Pick<Electron.IpcMain, "handle"> }} ipc
 * @param {ReturnType<typeof createSessionImport>} sessionImport
 * @param {(url: string) => Promise<void>} openExternal
 * @param {() => Electron.WebContents | null} [host] the Milagre window, the only sender these answer
 */
function handleSessionImport({ window, shared: ipcMain }, sessionImport, openExternal, host = () => null) {
  const fromWindow = (event) => {
    if (event.sender !== host()) throw new Error("Only the Milagre window can import sign-ins.");
  };
  window.handle("browser-panel:import-sources", (event) => (fromWindow(event), sessionImport.sources()));
  window.handle("browser-panel:import-sessions", (event, request) => (fromWindow(event), sessionImport.import(request ?? {})));
  window.handle("browser-panel:forget-imported", (event, from) => (fromWindow(event), sessionImport.forget(String(from))));
  window.handle(
    "browser-panel:open-privacy-settings",
    (event, pane) => (fromWindow(event), openExternal(pane === "files-and-folders" ? FILES_AND_FOLDERS : FULL_DISK_ACCESS)),
  );
  ipcMain.handle("browser-panel:imported-sites", () => sessionImport.imported());
}

module.exports = { createSessionImport, handleSessionImport, siteOf, chromiumKey, parseBinaryCookies };
