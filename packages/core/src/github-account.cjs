const crypto = require("node:crypto");

const TTL_MS = 30_000;

/**
 * Who `gh` reads GitHub as, so what was read under one sign-in is never shown under another: a hash of the token
 * `token()` resolves to, null when signed out or unreadable. Asked again at most every half minute.
 */
function githubAccount(token, { now = Date.now } = {}) {
  let known = null;
  return () => {
    if (known && known.until > now()) return known.value;
    const value = Promise.resolve()
      .then(token)
      .then(
        (out) => {
          const secret = String(out ?? "").trim();
          return secret ? crypto.createHash("sha256").update(secret).digest("hex").slice(0, 16) : null;
        },
        () => null,
      );
    known = { until: now() + TTL_MS, value };
    return value;
  };
}

module.exports = { githubAccount };
