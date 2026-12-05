// @ts-check
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { createDecipheriv, pbkdf2Sync } = require("node:crypto");

const MAX_SITES = 50;
const CHROME_EPOCH_SECONDS = 11644473600;
const MAC_EPOCH_SECONDS = 978307200;
const SAME_SITE = {
  "-1": "unspecified",
  0: "no_restriction",
  1: "lax",
  2: "strict",
};
/** A cookie's SameSite as Chromium takes it: None only on a secure cookie, which is the only place a browser keeps it. */
const sameSite = (value, secure) => (value === "no_restriction" && !secure ? "unspecified" : (value ?? "unspecified"));
const FULL_DISK_ACCESS = "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles";

/** The Chromium browsers whose cookies Milagre can read on a Mac: where their profiles live and their Keychain item. */
const CHROMIUM_MAC = [
  {
    id: "chrome",
    name: "Google Chrome",
    dir: "Google/Chrome",
    keychain: ["Chrome Safe Storage", "Chrome"],
  },
  {
    id: "arc",
    name: "Arc",
    dir: "Arc/User Data",
    keychain: ["Arc Safe Storage", "Arc"],
  },
  {
    id: "brave",
    name: "Brave",
    dir: "BraveSoftware/Brave-Browser",
    keychain: ["Brave Safe Storage", "Brave"],
  },
  {
    id: "edge",
    name: "Microsoft Edge",
    dir: "Microsoft Edge",
    keychain: ["Microsoft Edge Safe Storage", "Microsoft Edge"],
  },
  {
    id: "vivaldi",
    name: "Vivaldi",
    dir: "Vivaldi",
    keychain: ["Vivaldi Safe Storage", "Vivaldi"],
  },
  {
    id: "chromium",
    name: "Chromium",
    dir: "Chromium",
    keychain: ["Chromium Safe Storage", "Chromium"],
  },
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
 * A Chromium cookie value on Windows: plain, or `v10` AES-256-GCM under the key `Local State` keeps wrapped with DPAPI,
 * with the host hash newer databases prepend. `v20` cookies use App-Bound Encryption, whose key sits behind an elevated
 * COM service Milagre can't reach, so they return null and the caller counts them as failed.
 */
function decryptChromiumGcm(encrypted, key, dbVersion) {
  if (!encrypted?.length || !key) return null;
  if (!isV10(encrypted)) return null;
  const nonce = encrypted.subarray(3, 15);
  const tag = encrypted.subarray(encrypted.length - 16);
  const body = encrypted.subarray(15, encrypted.length - 16);
  const decipher = createDecipheriv("aes-256-gcm", key, nonce);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(body), decipher.final()]);
  return (dbVersion >= 24 ? plain.subarray(32) : plain).toString("utf8");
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
    try {
      await fs.copyFile(file, copy);
    } catch (error) {
      const code = /** @type {any} */ (error)?.code;
      if (code === "EBUSY" || code === "EPERM" || code === "EACCES")
        throw Object.assign(new Error("The browser is open and keeping its cookies locked. Quit it fully, then try again."), { code: "browser-open" });
      throw error;
    }
    for (const suffix of ["-wal", "-shm"]) await fs.copyFile(file + suffix, copy + suffix).catch(() => {});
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

const loadLocalState = (root) =>
  fs.readFile(path.join(root, "Local State"), "utf8").then(
    (text) => JSON.parse(text),
    () => null,
  );

/** A profile's cookie database: the newer `Network/Cookies`, else the older `Cookies`, or null when neither is there. */
async function cookieFileIn(root, dir) {
  const files = [path.join(root, dir, "Network", "Cookies"), path.join(root, dir, "Cookies")];
  return (await exists(files[0])) ? files[0] : (await exists(files[1])) ? files[1] : null;
}

/**
 * The Chromium browser profiles on this computer. On a Mac, the browsers in CHROMIUM_MAC, each with its Keychain item;
 * on Windows, Google Chrome only, under `%LOCALAPPDATA%\Google\Chrome\User Data`, with the DPAPI-wrapped key it carries.
 */
async function chromiumSourcesOf(platform, support, home) {
  const sources = [];
  if (platform === "darwin")
    for (const browser of CHROMIUM_MAC) {
      const root = path.join(support, browser.dir);
      const state = await loadLocalState(root);
      for (const [dir, info] of Object.entries(state?.profile?.info_cache ?? {})) {
        const file = await cookieFileIn(root, dir);
        if (file)
          sources.push({
            id: `${browser.id}:${dir}`,
            browser: browser.name,
            profile: String(info?.name ?? dir),
            kind: "chromium",
            os: "darwin",
            prompt: "keychain",
            file,
            keychain: browser.keychain,
          });
      }
    }
  else if (platform === "win32") {
    const root = path.join(home, "AppData", "Local", "Google", "Chrome", "User Data");
    const state = await loadLocalState(root);
    const encryptedKey = state?.os_crypt?.encrypted_key ?? null;
    for (const [dir, info] of Object.entries(state?.profile?.info_cache ?? {})) {
      const file = await cookieFileIn(root, dir);
      if (file)
        sources.push({
          id: `chrome:${dir}`,
          browser: "Google Chrome",
          profile: String(info?.name ?? dir),
          kind: "chromium",
          os: "win32",
          file,
          encryptedKey,
        });
    }
  }
  return sources;
}

/** The AES-256 key Chrome on Windows keeps in `Local State`, base64 and prefixed "DPAPI", unwrapped for the current user. */
async function winUnwrapKey(run, encryptedKey) {
  if (!encryptedKey) return null;
  const wrapped = Buffer.from(encryptedKey, "base64");
  if (wrapped.subarray(0, 5).toString("latin1") !== "DPAPI") return null;
  const blob = wrapped.subarray(5).toString("base64");
  if (!/^[A-Za-z0-9+/=]+$/.test(blob)) return null;
  const script =
    "Add-Type -AssemblyName System.Security; " +
    `[Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String('${blob}'),$null,'CurrentUser'))`;
  const key = Buffer.from((await run("powershell", ["-NoProfile", "-NonInteractive", "-Command", script])).trim(), "base64");
  return key.length === 32 ? key : null;
}

/**
 * Brings sign-ins from a browser on this computer into the Browser panel's own session, for the sites the person picks
 * and never a whole profile: those sessions then work for agents too. The cookies are read and decrypted here, in the
 * desktop app, set straight into the panel's session and never sent anywhere else; they don't sync.
 * @param {{
 *   session: () => Electron.Session;
 *   home?: string;
 *   platform?: NodeJS.Platform;
 *   run?: (command: string, args: string[]) => Promise<string>;
 *   dataDir: string;
 *   now?: () => number;
 * }} options
 */
function createSessionImport({ session, home = os.homedir(), platform = process.platform, run = execText, dataDir, now = Date.now }) {
  const support = platform === "darwin" ? path.join(home, "Library", "Application Support") : null;
  const logFile = path.join(dataDir, "browser-imported-sites.json");

  async function firefoxSources() {
    const roots = {
      darwin: support && path.join(support, "Firefox", "Profiles"),
      linux: path.join(home, ".mozilla", "firefox"),
      win32: path.join(process.env.APPDATA ?? path.join(home, "AppData", "Roaming"), "Mozilla", "Firefox", "Profiles"),
    };
    const root = roots[/** @type {"darwin" | "linux" | "win32"} */ (platform)];
    if (!root) return [];
    const dirs = await fs.readdir(root).catch(() => []);
    const sources = [];
    for (const dir of dirs) {
      const file = path.join(root, dir, "cookies.sqlite");
      if (await exists(file))
        sources.push({
          id: `firefox:${dir}`,
          browser: "Firefox",
          profile: dir.replace(/^[^.]+\./, ""),
          kind: "firefox",
          file,
        });
    }
    return sources;
  }

  function safariSource() {
    if (platform !== "darwin") return [];
    return [
      {
        id: "safari:default",
        browser: "Safari",
        profile: "Safari",
        kind: "safari",
        file: path.join(home, "Library", "Containers", "com.apple.Safari", "Data", "Library", "Cookies", "Cookies.binarycookies"),
      },
    ];
  }

  async function sources() {
    return [...safariSource(), ...(await chromiumSourcesOf(platform, support, home)), ...(await firefoxSources())];
  }

  async function find(id) {
    const source = (await sources()).find((item) => item.id === id);
    if (!source) throw new Error("That browser profile isn't on this computer anymore.");
    return source;
  }

  async function readSafari(source) {
    try {
      return parseBinaryCookies(await fs.readFile(source.file));
    } catch (error) {
      if (/** @type {any} */ (error).code === "EPERM" || /** @type {any} */ (error).code === "EACCES")
        throw Object.assign(
          new Error("Safari keeps its cookies behind Full Disk Access. Turn it on for Milagre in System Settings › Privacy & Security, then try again."),
          { code: "full-disk-access", settingsUrl: FULL_DISK_ACCESS },
        );
      if (/** @type {any} */ (error).code === "ENOENT") return [];
      throw error;
    }
  }

  const alive = (expires) => !expires || expires * 1000 > now();
  const writeLog = async (entries) => {
    await fs.mkdir(dataDir, { recursive: true });
    await fs.writeFile(logFile, JSON.stringify(entries.slice(0, 500)), {
      mode: 0o600,
    });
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

  async function readChromium(source, sites, withValues) {
    const read = await sqlite(source.file, "SELECT * FROM cookies");
    const rows = /** @type {any[]} */ (read.rows).filter((row) => !row.top_frame_site_key && !Number(row.has_cross_site_ancestor ?? 0));
    const picked = (sites ? rows.filter((row) => sites.has(siteOf(row.host_key))) : rows).filter((row) => alive(chromiumExpiry(row.expires_utc)));
    const decrypt = source.os === "win32" ? decryptChromiumGcm : decryptChromium;
    /** @type {Buffer | null} */
    let key = null;
    if (withValues && picked.some((row) => !row.value && isV10(row.encrypted_value)))
      key =
        source.os === "win32"
          ? await winUnwrapKey(run, source.encryptedKey)
          : chromiumKey(await run("security", ["find-generic-password", "-w", "-s", source.keychain[0], "-a", source.keychain[1]]));
    const valueOf = (row) => {
      if (!withValues) return null;
      if (row.value) return row.value;
      try {
        return key ? decrypt(Buffer.from(row.encrypted_value), key, read.version) : null;
      } catch {
        return null;
      }
    };
    return picked.map((row) => ({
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
    const rows = /** @type {any[]} */ ((await sqlite(source.file, "SELECT * FROM moz_cookies")).rows).filter((row) => !row.originAttributes);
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

  async function read(source, sites, withValues) {
    if (source.kind === "safari") return (await readSafari(source)).filter((cookie) => !sites || sites.has(siteOf(cookie.host)));
    if (source.kind === "firefox") return (await readFirefox(source)).filter((cookie) => !sites || sites.has(siteOf(cookie.host)));
    return readChromium(source, sites, withValues);
  }

  const live = (cookie) => alive(cookie.expires);

  async function log() {
    return fs.readFile(logFile, "utf8").then(
      (text) => JSON.parse(text),
      () => [],
    );
  }

  return {
    /** The browser profiles on this computer, without anything read from them. `prompt` is set when importing will ask the OS. */
    async sources() {
      return (await sources()).map(({ id, browser, profile, kind, prompt }) => ({
        id,
        browser,
        profile,
        kind,
        ...(prompt ? { prompt } : {}),
      }));
    },
    /** The sites a profile has sign-ins for, with how many cookies each, never their values. @param {string} id */
    async sites(id) {
      const counts = new Map();
      for (const cookie of await read(await find(id), null, false))
        if (live(cookie)) counts.set(siteOf(cookie.host), (counts.get(siteOf(cookie.host)) ?? 0) + 1);
      return [...counts].map(([site, cookies]) => ({ site, cookies })).sort((a, b) => a.site.localeCompare(b.site));
    },
    /**
     * Copies the picked sites' cookies into the Browser panel's session.
     * @param {{ source: string; sites: string[] }} request
     */
    import(request) {
      return exclusive(() => importSites(request));
    },
    /** The sites brought in so far, newest first: what, from where and when, never a value. */
    imported: log,
    /** Signs the Browser panel out of one imported site and forgets it. @param {string} site */
    forget(site) {
      return exclusive(() => forgetSite(site));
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

  /** @param {{ source: string; sites: string[] }} request */
  async function importSites({ source: id, sites }) {
    const picked = [...new Set((Array.isArray(sites) ? sites : []).filter((site) => typeof site === "string" && site))];
    if (!picked.length) throw new Error("Pick at least one site.");
    if (picked.length > MAX_SITES) throw new Error(`Pick at most ${MAX_SITES} sites at a time.`);
    const source = await find(id);
    const cookies = (await read(source, new Set(picked), true)).filter(live);
    const target = session();
    const counts = new Map(picked.map((site) => [site, { site, imported: 0, failed: 0 }]));
    for (const cookie of cookies) {
      const host = cookie.host.replace(/^\./, "");
      const entry = /** @type {{ imported: number; failed: number }} */ (counts.get(siteOf(cookie.host)));
      if (cookie.value === null) {
        entry.failed++;
        continue;
      }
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
        entry.imported++;
      } catch {
        entry.failed++;
      }
    }
    await target.cookies.flushStore().catch(() => {});
    const result = [...counts.values()];
    const at = now();
    const added = result
      .filter((entry) => entry.imported)
      .map((entry) => ({
        site: entry.site,
        from: `${source.browser} · ${source.profile}`,
        at,
      }));
    const kept = (await log()).filter((entry) => !added.some((item) => item.site === entry.site));
    await writeLog([...added, ...kept]);
    return { sites: result };
  }

  /** @param {string} site */
  async function forgetSite(site) {
    const target = session();
    for (const cookie of await target.cookies.get({})) {
      if (siteOf(cookie.domain ?? "") !== site) continue;
      const host = String(cookie.domain ?? "").replace(/^\./, "");
      await target.cookies.remove(`${cookie.secure ? "https" : "http"}://${host}${cookie.path ?? "/"}`, cookie.name);
    }
    if ((await target.cookies.get({})).some((cookie) => siteOf(cookie.domain ?? "") === site))
      throw new Error(`Some of ${site}'s sign-in couldn't be removed. Try again.`);
    await target.cookies.flushStore().catch(() => {});
    await writeLog((await log()).filter((entry) => entry.site !== site));
    return { forgotten: true };
  }
}

/**
 * The window's side of importing sign-ins. Reading a browser and importing go only through the window's own channel,
 * so only the person can start them; an agent's `milagre desktop` command can't. The list of imported sites, which holds
 * no value, is shared so the host can show it on the phone.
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
  window.handle("browser-panel:import-sites", (event, source) => (fromWindow(event), sessionImport.sites(String(source))));
  window.handle("browser-panel:import-sessions", (event, request) => (fromWindow(event), sessionImport.import(request ?? {})));
  window.handle("browser-panel:forget-imported", (event, site) => (fromWindow(event), sessionImport.forget(String(site))));
  window.handle("browser-panel:open-full-disk-access", (event) => (fromWindow(event), openExternal(FULL_DISK_ACCESS)));
  ipcMain.handle("browser-panel:imported-sites", () => sessionImport.imported());
}

module.exports = {
  createSessionImport,
  handleSessionImport,
  siteOf,
  chromiumKey,
  parseBinaryCookies,
  MAX_SITES,
};
