const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const TTL_MS = 30_000;

/** What changes when gh signs in, out or switches accounts: its token variables and its hosts file. */
function ghSignature(env = process.env) {
  const home = env.GH_CONFIG_DIR
    ? env.GH_CONFIG_DIR
    : env.XDG_CONFIG_HOME
      ? path.join(env.XDG_CONFIG_HOME, "gh")
      : process.platform === "win32" && env.AppData
        ? path.join(env.AppData, "GitHub CLI")
        : path.join(os.homedir(), ".config", "gh");
  let file = "none";
  try {
    const stat = fs.statSync(path.join(home, "hosts.yml"));
    file = `${stat.mtimeMs}:${stat.size}`;
  } catch {}
  return `${env.GH_TOKEN ?? ""}\0${env.GITHUB_TOKEN ?? ""}\0${file}`;
}

/**
 * Who `gh` reads GitHub as, so what was read under one sign-in is never shown under another: a hash of the token
 * `token()` resolves to, null when signed out or unreadable. Asked again when `signature()` changes, and at least every
 * half minute.
 */
function githubAccount(token, { now = Date.now, env = process.env, signature = () => ghSignature(env) } = {}) {
  let known = null;
  return () => {
    const sign = signature();
    if (known && known.until > now() && known.sign === sign) return known.value;
    const value = Promise.resolve()
      .then(token)
      .then(
        (out) => {
          const secret = String(out ?? "").trim();
          return secret ? crypto.createHash("sha256").update(secret).digest("hex").slice(0, 16) : null;
        },
        () => null,
      );
    known = { until: now() + TTL_MS, sign, value };
    return value;
  };
}

module.exports = { githubAccount, ghSignature };
