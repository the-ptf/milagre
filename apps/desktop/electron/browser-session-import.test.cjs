const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createCipheriv, createHash, randomBytes } = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const { createSessionImport, handleSessionImport, siteOf, chromiumKey, parseBinaryCookies, MAX_SITES } = require("./browser-session-import.cjs");

const FUTURE = Math.floor(Date.now() / 1000) + 86400 * 30;
const KEYCHAIN_PASSWORD = "keychain-secret";
const WIN_KEY = randomBytes(32);

function encryptChromium(value, host, password) {
  const cipher = createCipheriv("aes-128-cbc", chromiumKey(password), Buffer.alloc(16, 0x20));
  const plain = Buffer.concat([createHash("sha256").update(host).digest(), Buffer.from(value)]);
  return Buffer.concat([Buffer.from("v10"), cipher.update(plain), cipher.final()]);
}

function encryptChromiumWin(value, host, key) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const plain = Buffer.concat([createHash("sha256").update(host).digest(), Buffer.from(value)]);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([Buffer.from("v10"), nonce, body, cipher.getAuthTag()]);
}

function winCookieDb(file, rows) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE meta (key TEXT, value TEXT); INSERT INTO meta VALUES ('version', '24');");
  db.exec(
    "CREATE TABLE cookies (host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER, samesite INTEGER, top_frame_site_key TEXT DEFAULT '')",
  );
  const insert = db.prepare(
    "INSERT INTO cookies (host_key, name, value, encrypted_value, path, expires_utc, is_secure, is_httponly, samesite) VALUES (?, ?, '', ?, '/', ?, 1, 1, 1)",
  );
  const chromeExpiry = (FUTURE + 11644473600) * 1e6;
  for (const [host, name, encrypted] of rows) insert.run(host, name, encrypted, chromeExpiry);
  db.close();
}

function chromeWinProfiles(home) {
  const root = path.join(home, "AppData", "Local", "Google", "Chrome", "User Data");
  fs.mkdirSync(root, { recursive: true });
  const encryptedKey = Buffer.concat([Buffer.from("DPAPI"), Buffer.from("wrapped-dpapi-blob")]).toString("base64");
  fs.writeFileSync(
    path.join(root, "Local State"),
    JSON.stringify({
      os_crypt: {
        encrypted_key: encryptedKey,
        app_bound_encrypted_key: "QUJD",
      },
      profile: {
        info_cache: {
          Default: { name: "Personal" },
          "Profile 1": { name: "Work" },
        },
      },
    }),
  );
  winCookieDb(path.join(root, "Default", "Network", "Cookies"), [
    [".github.com", "user_session", encryptChromiumWin("gh-win-value", ".github.com", WIN_KEY)],
    [".newer.example", "sid", Buffer.from("v20a-format-app-bound-cannot-read")],
  ]);
  winCookieDb(path.join(root, "Profile 1", "Network", "Cookies"), [[".linear.app", "session", encryptChromiumWin("linear-win", ".linear.app", WIN_KEY)]]);
}

function chromeProfile(home) {
  const root = path.join(home, "Library", "Application Support", "Google", "Chrome");
  fs.mkdirSync(path.join(root, "Default", "Network"), { recursive: true });
  fs.writeFileSync(path.join(root, "Local State"), JSON.stringify({ profile: { info_cache: { Default: { name: "Work" } } } }));
  const db = new DatabaseSync(path.join(root, "Default", "Network", "Cookies"));
  db.exec("CREATE TABLE meta (key TEXT, value TEXT); INSERT INTO meta VALUES ('version', '24');");
  db.exec(
    "CREATE TABLE cookies (host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER, samesite INTEGER, top_frame_site_key TEXT DEFAULT '')",
  );
  const insert = db.prepare(
    "INSERT INTO cookies (host_key, name, value, encrypted_value, path, expires_utc, is_secure, is_httponly, samesite) VALUES (?, ?, '', ?, '/', ?, 1, 1, 1)",
  );
  const chromeExpiry = (FUTURE + 11644473600) * 1e6;
  insert.run(".github.com", "user_session", encryptChromium("gh-session-value", ".github.com", KEYCHAIN_PASSWORD), chromeExpiry);
  insert.run("github.com", "__Host-user_session_same_site", encryptChromium("gh-host-value", "github.com", KEYCHAIN_PASSWORD), chromeExpiry);
  insert.run(".bank.example", "auth", encryptChromium("bank-value", ".bank.example", KEYCHAIN_PASSWORD), chromeExpiry);
  insert.run(".old.example", "gone", encryptChromium("old", ".old.example", KEYCHAIN_PASSWORD), (1_000_000 + 11644473600) * 1e6);
  insert.run(".github.com", "broken", Buffer.from("v10not-a-real-ciphertext"), chromeExpiry);
  insert.run(".newer.example", "sid", Buffer.from("v20a-format-this-version-cannot-read"), chromeExpiry);
  db.prepare(
    "INSERT INTO cookies (host_key, name, value, encrypted_value, path, expires_utc, is_secure, is_httponly, samesite, top_frame_site_key) VALUES ('.github.com', 'embedded', '', ?, '/', ?, 1, 1, 0, 'https://other.example')",
  ).run(encryptChromium("partitioned", ".github.com", KEYCHAIN_PASSWORD), chromeExpiry);
  db.close();
}

function firefoxProfile(home) {
  const dir = path.join(home, "Library", "Application Support", "Firefox", "Profiles", "abc123.default-release");
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, "cookies.sqlite"));
  db.exec(
    "CREATE TABLE moz_cookies (host TEXT, name TEXT, value TEXT, path TEXT, expiry INTEGER, isSecure INTEGER, isHttpOnly INTEGER, sameSite INTEGER, originAttributes TEXT)",
  );
  db.prepare("INSERT INTO moz_cookies VALUES (?, ?, ?, '/', ?, 0, 0, 0, '')").run(".linear.app", "session", "linear-value", FUTURE);
  db.prepare("INSERT INTO moz_cookies VALUES (?, ?, ?, '/', ?, 0, 0, 0, '^userContextId=2')").run(".linear.app", "work", "container-value", FUTURE);
  db.close();
}

function binaryCookies(cookies) {
  const records = cookies.map(({ host, name, path: cookiePath, value, flags, expires }) => {
    const strings = [host, name, cookiePath, value].map((text) => Buffer.from(`${text}\0`));
    const header = Buffer.alloc(56);
    let offset = 56;
    const offsets = strings.map((text) => {
      const at = offset;
      offset += text.length;
      return at;
    });
    header.writeUInt32LE(offset, 0);
    header.writeUInt32LE(flags, 8);
    offsets.forEach((at, index) => header.writeUInt32LE(at, 16 + index * 4));
    header.writeDoubleLE(expires - 978307200, 40);
    return Buffer.concat([header, ...strings]);
  });
  const head = Buffer.alloc(8 + records.length * 4 + 4);
  head.writeUInt32BE(0x00000100, 0);
  head.writeUInt32LE(records.length, 4);
  let at = head.length;
  records.forEach((record, index) => {
    head.writeUInt32LE(at, 8 + index * 4);
    at += record.length;
  });
  const page = Buffer.concat([head, ...records]);
  const file = Buffer.alloc(12);
  file.write("cook", 0);
  file.writeUInt32BE(1, 4);
  file.writeUInt32BE(page.length, 8);
  return Buffer.concat([file, page]);
}

function fixture(t, { platform = "darwin" } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "milagre-import-home-"));
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "milagre-import-data-"));
  t.after(() => {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const jar = [];
  const commands = [];
  const session = {
    cookies: {
      set: async (cookie) => {
        if (cookie.name.startsWith("__Host-") && cookie.domain) throw new Error("__Host- cookies can't name a domain");
        jar.push(cookie);
      },
      get: async () =>
        jar.map((cookie) => ({
          ...cookie,
          domain: cookie.domain ?? new URL(cookie.url).hostname,
        })),
      remove: async (url, name) =>
        jar.splice(
          jar.findIndex((cookie) => cookie.name === name && new URL(cookie.url).hostname === new URL(url).hostname),
          1,
        ),
      flushStore: async () => {},
    },
  };
  const keychain = { wait: null };
  const run = async (command, args) => {
    commands.push([command, ...args]);
    await keychain.wait;
    return command === "powershell" ? WIN_KEY.toString("base64") : KEYCHAIN_PASSWORD;
  };
  const importer = createSessionImport({
    session: () => /** @type {any} */ (session),
    home,
    platform,
    run,
    dataDir,
  });
  return { home, importer, jar, commands, keychain };
}

test("a site is its registrable domain, roughly", () => {
  assert.equal(siteOf(".github.com"), "github.com");
  assert.equal(siteOf("api.github.com"), "github.com");
  assert.equal(siteOf("www.bbc.co.uk"), "bbc.co.uk");
  assert.equal(siteOf("octo.github.io"), "octo.github.io");
  assert.equal(siteOf("app.vercel.app"), "app.vercel.app", "a private suffix keeps tenants apart");
  assert.equal(siteOf("a.b.example.com.br"), "example.com.br");
  assert.equal(siteOf("localhost"), "localhost");
  assert.equal(siteOf("127.0.0.1"), "127.0.0.1");
});

test("Chrome's sites are listed with counts and no values, and only the picked ones come in, decrypted", async (t) => {
  const { home, importer, jar, commands } = fixture(t);
  chromeProfile(home);
  const sources = await importer.sources();
  assert.deepEqual(
    sources.map((source) => [source.id, source.browser, source.profile]),
    [
      ["safari:default", "Safari", "Safari"],
      ["chrome:Default", "Google Chrome", "Work"],
    ],
  );
  assert.deepEqual(await importer.sites("chrome:Default"), [
    { site: "bank.example", cookies: 1 },
    { site: "github.com", cookies: 3 },
    { site: "newer.example", cookies: 1 },
  ]);
  assert.equal(commands.length, 0, "listing sites never asks the Keychain");
  const result = await importer.import({
    source: "chrome:Default",
    sites: ["github.com"],
  });
  assert.deepEqual(result, { sites: [{ site: "github.com", imported: 2, failed: 1 }] }, "a value that won't decrypt counts as failed and the rest come in");
  assert.deepEqual(commands, [["security", "find-generic-password", "-w", "-s", "Chrome Safe Storage", "-a", "Chrome"]]);
  assert.deepEqual(
    jar.map((cookie) => [cookie.name, cookie.value, cookie.domain ?? null, cookie.url, cookie.sameSite]),
    [
      ["user_session", "gh-session-value", ".github.com", "https://github.com/", "lax"],
      ["__Host-user_session_same_site", "gh-host-value", null, "https://github.com/", "lax"],
    ],
  );
  assert.equal(
    jar.some((cookie) => cookie.value === "bank-value"),
    false,
    "a site nobody picked stays out",
  );
  assert.deepEqual(
    (await importer.imported()).map((entry) => [entry.site, entry.from]),
    [["github.com", "Google Chrome · Work"]],
  );
});

test("on Windows, Chrome's profiles are each a source with no OS prompt", async (t) => {
  const { home, importer } = fixture(t, { platform: "win32" });
  chromeWinProfiles(home);
  const chromium = (await importer.sources()).filter((source) => source.kind === "chromium");
  assert.deepEqual(
    chromium.map((source) => [source.id, source.browser, source.profile]),
    [
      ["chrome:Default", "Google Chrome", "Personal"],
      ["chrome:Profile 1", "Google Chrome", "Work"],
    ],
  );
  assert.equal(chromium[0].prompt, undefined, "Windows unwraps the key silently, so no Keychain prompt line");
});

test("on Windows, a v10 cookie is decrypted with the DPAPI-unwrapped key and a v20 one fails by itself", async (t) => {
  const { home, importer, jar, commands } = fixture(t, { platform: "win32" });
  chromeWinProfiles(home);
  assert.deepEqual(await importer.sites("chrome:Default"), [
    { site: "github.com", cookies: 1 },
    { site: "newer.example", cookies: 1 },
  ]);
  assert.equal(commands.filter((command) => command[0] === "powershell").length, 0, "listing sites never unwraps the key");
  const result = await importer.import({
    source: "chrome:Default",
    sites: ["github.com", "newer.example"],
  });
  assert.deepEqual(result, {
    sites: [
      { site: "github.com", imported: 1, failed: 0 },
      { site: "newer.example", imported: 0, failed: 1 },
    ],
  });
  assert.deepEqual(
    jar.map((cookie) => [cookie.name, cookie.value]),
    [["user_session", "gh-win-value"]],
  );
  assert.equal(commands.filter((command) => command[0] === "powershell").length, 1, "the key is unwrapped once for the profile");
});

test("on Windows, importing only an app-bound v20 site never unwraps the key", async (t) => {
  const { home, importer, jar, commands } = fixture(t, { platform: "win32" });
  chromeWinProfiles(home);
  assert.deepEqual(
    await importer.import({
      source: "chrome:Default",
      sites: ["newer.example"],
    }),
    {
      sites: [{ site: "newer.example", imported: 0, failed: 1 }],
    },
  );
  assert.deepEqual(jar, []);
  assert.equal(commands.filter((command) => command[0] === "powershell").length, 0);
});

test(
  "a cookie file locked by an open browser fails with a clear message",
  {
    skip: process.platform === "win32" ? "needs POSIX permissions to simulate the lock" : false,
  },
  async (t) => {
    const { home, importer } = fixture(t);
    chromeProfile(home);
    const file = path.join(home, "Library", "Application Support", "Google", "Chrome", "Default", "Network", "Cookies");
    fs.chmodSync(file, 0o000);
    await assert.rejects(
      importer.import({ source: "chrome:Default", sites: ["github.com"] }),
      (error) => error.code === "browser-open" && /open/i.test(error.message),
    );
    fs.chmodSync(file, 0o600);
  },
);

test("a site whose cookies are in a format Milagre can't read never asks the Keychain", async (t) => {
  const { home, importer, jar, commands } = fixture(t);
  chromeProfile(home);
  assert.deepEqual(
    await importer.import({
      source: "chrome:Default",
      sites: ["newer.example"],
    }),
    {
      sites: [{ site: "newer.example", imported: 0, failed: 1 }],
    },
  );
  assert.deepEqual(commands, []);
  assert.deepEqual(jar, []);
});

test("Firefox needs no Keychain, and a site can be forgotten again", async (t) => {
  const { home, importer, jar, commands } = fixture(t);
  firefoxProfile(home);
  assert.deepEqual(await importer.sites("firefox:abc123.default-release"), [{ site: "linear.app", cookies: 1 }]);
  await importer.import({
    source: "firefox:abc123.default-release",
    sites: ["linear.app"],
  });
  assert.deepEqual(
    jar.map((cookie) => [cookie.name, cookie.value, cookie.sameSite]),
    [["session", "linear-value", "unspecified"]],
  );
  assert.equal(commands.length, 0);
  await importer.forget("linear.app");
  assert.deepEqual(jar, []);
  assert.deepEqual(await importer.imported(), []);
  await importer.import({
    source: "firefox:abc123.default-release",
    sites: ["linear.app"],
  });
  await importer.cleared();
  assert.deepEqual(await importer.imported(), [], "signing the whole panel out forgets what was imported");
});

test("Safari's binary cookie file is read, and without Full Disk Access the import says how to allow it", async (t) => {
  const parsed = parseBinaryCookies(
    binaryCookies([
      {
        host: ".vercel.com",
        name: "authorization",
        path: "/",
        value: "vercel-value",
        flags: 5,
        expires: FUTURE,
      },
    ]),
  );
  assert.deepEqual(parsed, [
    {
      host: ".vercel.com",
      name: "authorization",
      path: "/",
      value: "vercel-value",
      secure: true,
      httpOnly: true,
      expires: FUTURE,
      sameSite: "unspecified",
    },
  ]);
  const { home, importer } = fixture(t);
  const file = path.join(home, "Library", "Containers", "com.apple.Safari", "Data", "Library", "Cookies", "Cookies.binarycookies");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    binaryCookies([
      {
        host: ".vercel.com",
        name: "authorization",
        path: "/",
        value: "vercel-value",
        flags: 5,
        expires: FUTURE,
      },
    ]),
  );
  assert.deepEqual(await importer.sites("safari:default"), [{ site: "vercel.com", cookies: 1 }]);
  fs.chmodSync(file, 0o000);
  await assert.rejects(importer.sites("safari:default"), (error) => error.code === "full-disk-access" && /Full Disk Access/.test(error.message));
  fs.chmodSync(file, 0o600);
});

test("an import names its sites, at most a handful, from a profile that exists", async (t) => {
  const { home, importer } = fixture(t);
  chromeProfile(home);
  await assert.rejects(importer.import({ source: "chrome:Default", sites: [] }), /at least one site/);
  await assert.rejects(
    importer.import({
      source: "chrome:Default",
      sites: Array.from({ length: MAX_SITES + 1 }, (_, index) => `s${index}.com`),
    }),
    /at most/,
  );
  await assert.rejects(importer.import({ source: "chrome:Other", sites: ["github.com"] }), /isn't on this computer/);
  assert.deepEqual(await fixture(t, { platform: "linux" }).importer.sources(), []);
});

test("reading and importing answer only the Milagre window on its own channel; only the list of sites is shared", async () => {
  const window = new Map();
  const shared = [];
  const milagre = { id: 1 };
  handleSessionImport(
    {
      window: { handle: (name, handler) => window.set(name, handler) },
      shared: { handle: (name) => shared.push(name) },
    },
    /** @type {any} */ ({ sources: async () => ["profiles"] }),
    async () => {},
    () => /** @type {any} */ (milagre),
  );
  assert.deepEqual(shared, ["browser-panel:imported-sites"]);
  assert.ok(window.has("browser-panel:import-sessions") && window.has("browser-panel:import-sites"));
  assert.deepEqual(await window.get("browser-panel:import-sources")({ sender: milagre }), ["profiles"]);
  assert.throws(() => window.get("browser-panel:import-sources")({ sender: { id: 2 } }), /Only the Milagre window/);
});

test("a Sign out started while an import waits on the Keychain lands after it, so nothing comes back", async (t) => {
  const { home, importer, jar, keychain } = fixture(t);
  chromeProfile(home);
  let approve = () => {};
  keychain.wait = new Promise((resolve) => (approve = resolve));
  const importing = importer.import({
    source: "chrome:Default",
    sites: ["github.com"],
  });
  const order = [];
  const signingOut = importer.exclusive(async () => {
    order.push(`sign out with ${jar.length} cookies`);
    jar.length = 0;
    await importer.cleared();
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(order, [], "Sign out waits for the import");
  approve();
  await importing;
  await signingOut;
  assert.deepEqual(order, ["sign out with 2 cookies"]);
  assert.deepEqual(jar, []);
  assert.deepEqual(await importer.imported(), []);
});
