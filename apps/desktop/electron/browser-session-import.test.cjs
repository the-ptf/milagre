const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createCipheriv, createHash, randomBytes } = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const { createSessionImport, handleSessionImport, siteOf, chromiumKey, parseBinaryCookies } = require("./browser-session-import.cjs");

const FUTURE = Math.floor(Date.now() / 1000) + 86400 * 30;
const KEYCHAIN_PASSWORD = "keychain-secret";
const WIN_KEY = randomBytes(32);

function encryptChromiumWin(value, host) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", WIN_KEY, nonce);
  const plain = Buffer.concat([createHash("sha256").update(host).digest(), Buffer.from(value)]);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([Buffer.from("v10"), nonce, body, cipher.getAuthTag()]);
}

function chromeWindowsProfiles(home) {
  const root = path.join(home, "AppData", "Local", "Google", "Chrome", "User Data");
  const encryptedKey = Buffer.concat([Buffer.from("DPAPI"), Buffer.from("wrapped-dpapi-blob")]).toString("base64");
  const profiles = { Default: { name: "Personal" }, "Profile 1": { name: "Work" } };
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(
    path.join(root, "Local State"),
    JSON.stringify({ os_crypt: { encrypted_key: encryptedKey }, profile: { info_cache: profiles, last_used: "Profile 1" } }),
  );
  const rows = {
    Default: [
      [".github.com", "user_session", encryptChromiumWin("gh-win-value", ".github.com")],
      [".newer.example", "sid", Buffer.from("v20a-format-app-bound-cannot-read")],
    ],
    "Profile 1": [[".linear.app", "session", encryptChromiumWin("linear-win", ".linear.app")]],
  };
  for (const [dir, cookies] of Object.entries(rows)) {
    fs.mkdirSync(path.join(root, dir, "Network"), { recursive: true });
    const db = new DatabaseSync(path.join(root, dir, "Network", "Cookies"));
    db.exec("CREATE TABLE meta (key TEXT, value TEXT); INSERT INTO meta VALUES ('version', '24');");
    db.exec(
      "CREATE TABLE cookies (host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER, samesite INTEGER, top_frame_site_key TEXT DEFAULT '')",
    );
    const insert = db.prepare(
      "INSERT INTO cookies (host_key, name, value, encrypted_value, path, expires_utc, is_secure, is_httponly, samesite) VALUES (?, ?, '', ?, '/', ?, 1, 1, 1)",
    );
    for (const [host, name, encrypted] of cookies) insert.run(host, name, encrypted, (FUTURE + 11644473600) * 1e6);
    db.close();
  }
}

function encryptChromium(value, host, password) {
  const cipher = createCipheriv("aes-128-cbc", chromiumKey(password), Buffer.alloc(16, 0x20));
  const plain = Buffer.concat([createHash("sha256").update(host).digest(), Buffer.from(value)]);
  return Buffer.concat([Buffer.from("v10"), cipher.update(plain), cipher.final()]);
}

function chromeProfile(home) {
  const root = path.join(home, "Library", "Application Support", "Google", "Chrome");
  fs.mkdirSync(path.join(root, "Default", "Network"), { recursive: true });
  fs.writeFileSync(path.join(root, "Local State"), JSON.stringify({ profile: { info_cache: { Default: { name: "Work" } } } }));
  const file = path.join(root, "Default", "Network", "Cookies");
  const db = new DatabaseSync(file);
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
  return file;
}

function firefoxProfile(home, profiles = path.join(home, "Library", "Application Support", "Firefox", "Profiles")) {
  const dir = path.join(profiles, "abc123.default-release");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "cookies.sqlite");
  const db = new DatabaseSync(file);
  db.exec(
    "CREATE TABLE moz_cookies (host TEXT, name TEXT, value TEXT, path TEXT, expiry INTEGER, isSecure INTEGER, isHttpOnly INTEGER, sameSite INTEGER, originAttributes TEXT)",
  );
  db.prepare("INSERT INTO moz_cookies VALUES (?, ?, ?, '/', ?, 0, 0, 0, '')").run(".linear.app", "session", "linear-value", FUTURE);
  db.prepare("INSERT INTO moz_cookies VALUES (?, ?, ?, '/', ?, 0, 0, 0, '^userContextId=2')").run(".linear.app", "work", "container-value", FUTURE);
  db.close();
  return file;
}

/** A Firefox profile named work, signed in to github.com with one cookie of this name. */
function workProfile(home, name) {
  const dir = path.join(home, "Library", "Application Support", "Firefox", "Profiles", "xyz.work");
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, "cookies.sqlite"));
  db.exec(
    "CREATE TABLE moz_cookies (host TEXT, name TEXT, value TEXT, path TEXT, expiry INTEGER, isSecure INTEGER, isHttpOnly INTEGER, sameSite INTEGER, originAttributes TEXT)",
  );
  db.prepare("INSERT INTO moz_cookies VALUES ('.github.com', ?, 'work-value', '/', ?, 1, 1, 0, '')").run(name, FUTURE);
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
  const refused = new Set();
  const commands = [];
  const session = {
    cookies: {
      set: async (cookie) => {
        if (cookie.name.startsWith("__Host-") && cookie.domain) throw new Error("__Host- cookies can't name a domain");
        if (refused.has(cookie.name)) throw new Error("refused");
        jar.push(cookie);
      },
      get: async () => jar.map((cookie) => ({ ...cookie, domain: cookie.domain ?? new URL(cookie.url).hostname })),
      remove: async (url, name) =>
        jar.splice(
          jar.findIndex((cookie) => cookie.name === name && new URL(cookie.url).hostname === new URL(url).hostname),
          1,
        ),
      flushStore: async () => {},
    },
  };
  const keychain = { wait: null, fail: "" };
  const run = async (command, args) => {
    commands.push([command, ...args]);
    await keychain.wait;
    if (keychain.fail) throw new Error(`Command failed: ${command}\n${keychain.fail}`);
    return command === "powershell" ? WIN_KEY.toString("base64") : KEYCHAIN_PASSWORD;
  };
  const localAppData = path.join(home, "AppData", "Local");
  const appData = path.join(home, "AppData", "Roaming");
  const importer = createSessionImport({ session: () => /** @type {any} */ (session), home, platform, run, dataDir, localAppData, appData });
  return { home, importer, jar, commands, keychain, refused, dataDir };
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

test("the profile used last comes first, and nothing is read from it until Import", async (t) => {
  const { home, importer, commands } = fixture(t);
  const chrome = chromeProfile(home);
  const firefox = firefoxProfile(home);
  const day = 86400;
  fs.utimesSync(chrome, FUTURE - 2 * day, FUTURE - 2 * day);
  fs.utimesSync(firefox, FUTURE - day, FUTURE - day);
  assert.deepEqual(
    (await importer.sources()).map((source) => [source.id, source.browser, source.profile, source.lastUsed]),
    [
      ["firefox:abc123.default-release", "Firefox", "default-release", true],
      ["chrome:Default", "Google Chrome", "Work", false],
      ["safari:default", "Safari", "Safari", false],
    ],
  );
  fs.utimesSync(chrome, FUTURE, FUTURE);
  assert.equal((await importer.sources())[0].id, "chrome:Default", "a profile whose cookies changed since is the one used last");
  assert.deepEqual(commands, [], "listing profiles never asks the Keychain");
});

test("a Chrome profile comes in whole, decrypted, without partitioned or expired cookies", async (t) => {
  const { home, importer, jar, commands } = fixture(t);
  chromeProfile(home);
  assert.deepEqual(await importer.import({ source: "chrome:Default" }), { from: "Google Chrome · Work", sites: 2, imported: 3, failed: 2 });
  assert.deepEqual(commands, [["security", "find-generic-password", "-w", "-s", "Chrome Safe Storage", "-a", "Chrome"]]);
  assert.deepEqual(
    jar.map((cookie) => [cookie.name, cookie.value, cookie.domain ?? null, cookie.url, cookie.sameSite]),
    [
      ["user_session", "gh-session-value", ".github.com", "https://github.com/", "lax"],
      ["__Host-user_session_same_site", "gh-host-value", null, "https://github.com/", "lax"],
      ["auth", "bank-value", ".bank.example", "https://bank.example/", "lax"],
    ],
  );
  assert.deepEqual(
    (await importer.imported()).map(({ from, sites }) => [from, sites]),
    [["Google Chrome · Work", ["bank.example", "github.com"]]],
  );
});

test("on Windows, each Chrome profile is a source, with no Keychain prompt", async (t) => {
  const { home, importer } = fixture(t, { platform: "win32" });
  chromeWindowsProfiles(home);
  const chrome = (await importer.sources()).filter((source) => source.kind === "chromium");
  assert.deepEqual(chrome.map((source) => [source.id, source.profile, source.prompt ?? null]).sort(), [
    ["chrome:Default", "Personal", null],
    ["chrome:Profile 1", "Work", null],
  ]);
});

test("on Windows, v10 cookies decrypt with the DPAPI-unwrapped key and v20 ones fail by themselves", async (t) => {
  const { home, importer, jar, commands } = fixture(t, { platform: "win32" });
  chromeWindowsProfiles(home);
  assert.deepEqual(await importer.import({ source: "chrome:Default" }), { from: "Google Chrome · Personal", sites: 1, imported: 1, failed: 1 });
  assert.deepEqual(
    jar.map((cookie) => [cookie.name, cookie.value]),
    [["user_session", "gh-win-value"]],
  );
  assert.equal(commands.filter(([command]) => command === "powershell").length, 1);
});

test("on Windows, a damaged Chrome Local State still lists the other browsers", async (t) => {
  const { home, importer } = fixture(t, { platform: "win32" });
  const root = path.join(home, "AppData", "Local", "Google", "Chrome", "User Data");
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, "Local State"), "{ truncated");
  firefoxProfile(home, path.join(home, "AppData", "Roaming", "Mozilla", "Firefox", "Profiles"));
  assert.deepEqual(
    (await importer.sources()).map((source) => source.id),
    ["firefox:abc123.default-release"],
  );
});

test("a write-ahead log that can't be copied fails the read instead of importing an older snapshot", async (t) => {
  const { home, importer, jar } = fixture(t);
  fs.mkdirSync(`${firefoxProfile(home)}-wal`);
  await assert.rejects(importer.import({ source: "firefox:abc123.default-release" }), (error) => ["read-failed", "access-blocked"].includes(error.code));
  assert.deepEqual(jar, []);
});

test("on Windows, a Firefox write-ahead log that can't be copied asks to quit Firefox, not to change macOS settings", async (t) => {
  const { home, importer } = fixture(t, { platform: "win32" });
  fs.mkdirSync(`${firefoxProfile(home, path.join(home, "AppData", "Roaming", "Mozilla", "Firefox", "Profiles"))}-wal`);
  await assert.rejects(
    importer.import({ source: "firefox:abc123.default-release" }),
    (error) => error.code === "read-failed" && /Quit Firefox/.test(error.message),
  );
});

test("on Windows, a key DPAPI won't unwrap is said plainly and imports nothing", async (t) => {
  const { home, importer, jar, keychain } = fixture(t, { platform: "win32" });
  chromeWindowsProfiles(home);
  keychain.fail = "CryptUnprotectData failed";
  await assert.rejects(importer.import({ source: "chrome:Default" }), (error) => error.code === "key-unavailable");
  assert.deepEqual(jar, []);
});

test("the Keychain saying no, or having no key, is said plainly and imports nothing", async (t) => {
  const { home, importer, jar, keychain } = fixture(t);
  chromeProfile(home);
  keychain.fail = "security: SecKeychainSearchCopyNext: The user name or passphrase you entered is not correct.";
  await assert.rejects(
    importer.import({ source: "chrome:Default" }),
    (error) => error.code === "keychain-denied" && /didn't unlock Google Chrome's cookies/.test(error.message),
  );
  keychain.fail = "security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain.";
  await assert.rejects(importer.import({ source: "chrome:Default" }), (error) => error.code === "keychain-missing");
  assert.deepEqual(jar, []);
  assert.deepEqual(await importer.imported(), []);
});

test("macOS keeping Milagre out of a browser shows that browser, and Import says where to let it in", async (t) => {
  const { home, importer } = fixture(t);
  chromeProfile(home);
  const state = path.join(home, "Library", "Application Support", "Google", "Chrome", "Local State");
  fs.chmodSync(state, 0o000);
  assert.deepEqual(
    (await importer.sources()).map((source) => [source.id, source.blocked ?? false, source.lastUsed]),
    [
      ["chrome", true, true],
      ["safari:default", false, false],
    ],
    "macOS still lets Milagre see when the browser was used, so the one used last still comes first",
  );
  await assert.rejects(
    importer.import({ source: "chrome" }),
    (error) => error.code === "access-blocked" && /Files & Folders/.test(error.message) && /Privacy_FilesAndFolders/.test(error.settingsUrl),
  );
  fs.chmodSync(state, 0o600);
});

test("a cookie database that can't be read asks to quit the browser", async (t) => {
  const { home, importer } = fixture(t);
  fs.writeFileSync(firefoxProfile(home), "not a database");
  await assert.rejects(
    importer.import({ source: "firefox:abc123.default-release" }),
    (error) => error.code === "read-failed" && /Quit Firefox/.test(error.message),
  );
});

test("Firefox needs no Keychain, and an import can be signed out again", async (t) => {
  const { home, importer, jar, commands } = fixture(t);
  firefoxProfile(home);
  await importer.import({ source: "firefox:abc123.default-release" });
  assert.deepEqual(
    jar.map((cookie) => [cookie.name, cookie.value, cookie.sameSite]),
    [["session", "linear-value", "unspecified"]],
  );
  assert.equal(commands.length, 0);
  await importer.forget("Firefox · default-release");
  assert.deepEqual(jar, []);
  assert.deepEqual(await importer.imported(), []);
  await importer.import({ source: "firefox:abc123.default-release" });
  await importer.cleared();
  assert.deepEqual(await importer.imported(), [], "signing the whole panel out forgets what was imported");
});

test("each site belongs to the import that last wrote it, and a repeat import keeps the sites it missed", async (t) => {
  const { home, importer, jar } = fixture(t);
  const chrome = chromeProfile(home);
  workProfile(home, "work_session");
  const rows = async () => (await importer.imported()).map(({ from, sites }) => [from, sites]);

  await importer.import({ source: "chrome:Default" });
  await importer.import({ source: "firefox:xyz.work" });
  assert.deepEqual(await rows(), [
    ["Firefox · work", ["github.com"]],
    ["Google Chrome · Work", ["bank.example"]],
  ]);
  assert.deepEqual(
    jar.filter((cookie) => siteOf(cookie.domain ?? new URL(cookie.url).hostname) === "github.com").map((cookie) => cookie.name),
    ["work_session"],
    "Firefox taking github.com clears the github.com cookies Chrome brought in, so none outlive the row that could sign them out",
  );
  await importer.forget("Google Chrome · Work");
  assert.deepEqual(
    [...new Set(jar.map((cookie) => siteOf(cookie.domain ?? new URL(cookie.url).hostname)))],
    ["github.com"],
    "signing Chrome out leaves github.com, which Firefox brought in last, and removes bank.example",
  );
  assert.ok(jar.some((cookie) => cookie.name === "work_session"));

  await importer.import({ source: "chrome:Default" });
  const live = new DatabaseSync(chrome);
  live.exec("DELETE FROM cookies WHERE host_key = '.bank.example'");
  live.close();
  await importer.import({ source: "chrome:Default" });
  assert.deepEqual((await rows())[0], ["Google Chrome · Work", ["bank.example", "github.com"]], "a site the newer import missed stays on its row");
  await importer.forget("Google Chrome · Work");
  assert.equal(
    jar.some((cookie) => cookie.name === "auth"),
    false,
    "Sign out still reaches the cookie the earlier import brought in",
  );
});

test("an import that can't store a site it took puts that site's earlier sign-in back on its earlier row", async (t) => {
  const { home, importer, jar } = fixture(t);
  chromeProfile(home);
  workProfile(home, "__Host-work");
  const github = () =>
    jar
      .filter((cookie) => siteOf(cookie.domain ?? new URL(cookie.url).hostname) === "github.com")
      .map((cookie) => [cookie.name, cookie.value])
      .sort();

  await importer.import({ source: "chrome:Default" });
  const before = github();
  const beforeRows = await importer.imported();
  assert.deepEqual(await importer.import({ source: "firefox:xyz.work" }), { from: "Firefox · work", sites: 0, imported: 0, failed: 1 });
  assert.deepEqual(github(), before, "Chrome's github.com sign-in is back");
  assert.deepEqual(await importer.imported(), beforeRows, "and github.com stays on Chrome's row");
});

test("an import that can neither replace a site nor put its earlier sign-in back says so", async (t) => {
  const { home, importer, refused } = fixture(t);
  chromeProfile(home);
  workProfile(home, "__Host-work");
  await importer.import({ source: "chrome:Default" });
  refused.add("user_session");
  const result = await importer.import({ source: "firefox:xyz.work" });
  assert.match(result.warning, /Firefox · work couldn't replace the sign-in to github\.com, and the earlier one couldn't be put back/);
  assert.equal(result.imported, 0);
});

test("every imported profile keeps its record, however many there are", async (t) => {
  const { home, importer, dataDir } = fixture(t);
  chromeProfile(home);
  const many = Array.from({ length: 120 }, (_, index) => ({ from: `Profile ${index}`, at: index, sites: [`site${index}.example`] }));
  fs.writeFileSync(path.join(dataDir, "browser-imported-sites.json"), JSON.stringify(many));
  await importer.import({ source: "chrome:Default" });
  const rows = await importer.imported();
  assert.equal(rows.length, 121);
  assert.deepEqual(rows.at(-1), many.at(-1));
});

test("sites imported one by one before are listed under the profile they came from", async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "milagre-import-old-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  fs.writeFileSync(
    path.join(dataDir, "browser-imported-sites.json"),
    JSON.stringify([
      { site: "github.com", from: "Google Chrome · Work", at: 2 },
      { site: "linear.app", from: "Google Chrome · Work", at: 1 },
    ]),
  );
  const old = createSessionImport({ session: () => /** @type {any} */ ({}), dataDir, platform: "linux" });
  assert.deepEqual(await old.imported(), [{ from: "Google Chrome · Work", at: 2, sites: ["github.com", "linear.app"] }]);
});

test("Safari's binary cookie file is read, and without Full Disk Access the import says how to allow it", async (t) => {
  const parsed = parseBinaryCookies(
    binaryCookies([{ host: ".vercel.com", name: "authorization", path: "/", value: "vercel-value", flags: 5, expires: FUTURE }]),
  );
  assert.deepEqual(parsed, [
    { host: ".vercel.com", name: "authorization", path: "/", value: "vercel-value", secure: true, httpOnly: true, expires: FUTURE, sameSite: "unspecified" },
  ]);
  const { home, importer, jar } = fixture(t);
  const file = path.join(home, "Library", "Containers", "com.apple.Safari", "Data", "Library", "Cookies", "Cookies.binarycookies");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, binaryCookies([{ host: ".vercel.com", name: "authorization", path: "/", value: "vercel-value", flags: 5, expires: FUTURE }]));
  assert.deepEqual(await importer.import({ source: "safari:default" }), { from: "Safari · Safari", sites: 1, imported: 1, failed: 0 });
  assert.equal(jar.length, 1);
  fs.chmodSync(file, 0o000);
  await assert.rejects(importer.import({ source: "safari:default" }), (error) => error.code === "full-disk-access" && /Full Disk Access/.test(error.message));
  fs.chmodSync(file, 0o600);
});

test("an import names a profile that exists", async (t) => {
  const { home, importer } = fixture(t);
  chromeProfile(home);
  await assert.rejects(importer.import({ source: "chrome:Other" }), /isn't on this computer/);
  assert.deepEqual(await fixture(t, { platform: "linux" }).importer.sources(), []);
});

test("reading and importing answer only the Milagre window on its own channel; only the list of sites is shared", async () => {
  const window = new Map();
  const shared = [];
  const milagre = { id: 1 };
  handleSessionImport(
    { window: { handle: (name, handler) => window.set(name, handler) }, shared: { handle: (name) => shared.push(name) } },
    /** @type {any} */ ({ sources: async () => ["profiles"] }),
    async () => {},
    () => /** @type {any} */ (milagre),
  );
  assert.deepEqual(shared, ["browser-panel:imported-sites"]);
  assert.ok(window.has("browser-panel:import-sessions") && window.has("browser-panel:open-privacy-settings"));
  assert.deepEqual(await window.get("browser-panel:import-sources")({ sender: milagre }), ["profiles"]);
  assert.throws(() => window.get("browser-panel:import-sources")({ sender: { id: 2 } }), /Only the Milagre window/);
});

test("a Sign out started while an import waits on the Keychain lands after it, so nothing comes back", async (t) => {
  const { home, importer, jar, keychain } = fixture(t);
  chromeProfile(home);
  let approve = () => {};
  keychain.wait = new Promise((resolve) => (approve = resolve));
  const importing = importer.import({ source: "chrome:Default" });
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
  assert.deepEqual(order, ["sign out with 3 cookies"]);
  assert.deepEqual(jar, []);
  assert.deepEqual(await importer.imported(), []);
});
