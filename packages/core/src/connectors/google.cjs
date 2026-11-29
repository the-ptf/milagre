const GMAIL_SCOPES = ["gmail.readonly", "gmail.compose", "gmail.modify", "gmail.settings.basic"].map((scope) => `https://www.googleapis.com/auth/${scope}`);

/** Google's metadata lists every scope that would do as alternatives (full mail access included), and the MCP SDK asks for all of them; ask for the ones Google's setup guide names. */
function scopeFor(url) {
  try {
    return new URL(url).host === "gmailmcp.googleapis.com" ? GMAIL_SCOPES.join(" ") : undefined;
  } catch {
    return undefined;
  }
}

/** Google's web clients return no refresh token without `access_type=offline`, nor on a later consent without `prompt=consent`. */
function authorizationUrl(url) {
  const next = new URL(String(url));
  if (next.host !== "accounts.google.com") return next;
  next.searchParams.set("access_type", "offline");
  next.searchParams.set("prompt", "consent");
  return next;
}

module.exports = { scopeFor, authorizationUrl };
