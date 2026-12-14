/**
 * The address a client is counted under: an IPv4 address as is, an IPv6 one by its /64, which one subscriber
 * usually holds whole, and an IPv4-mapped IPv6 address as the IPv4 address it carries.
 */
export function addressKey(ip) {
  const text = typeof ip === "string" ? ip.trim().toLowerCase() : "";
  if (!text.includes(":")) return text;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text);
  if (mapped) return mapped[1];
  const halves = text.split("::");
  if (halves.length > 2) return text;
  const groupsOf = (part) => (part ? part.split(":") : []);
  const head = groupsOf(halves[0]),
    tail = groupsOf(halves[1]);
  const groups = halves.length === 2 ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail] : head;
  if (groups.length !== 8 || !groups.every((group) => /^[0-9a-f]{1,4}$/.test(group))) return text;
  return `${groups
    .slice(0, 4)
    .map((group) => parseInt(group, 16).toString(16))
    .join(":")}::/64`;
}

/** A token bucket per key: `burst` at once, refilled at `perSecond`. Forgets the least recently seen key past `maxKeys`. */
export function createRateLimit({ burst, perSecond, now = Date.now, maxKeys = 4096 }) {
  const buckets = new Map();
  return {
    take(key) {
      const at = now();
      const last = buckets.get(key);
      const tokens = last ? Math.min(burst, last.tokens + ((at - last.at) / 1000) * perSecond) : burst;
      const allowed = tokens >= 1;
      buckets.delete(key);
      buckets.set(key, { tokens: allowed ? tokens - 1 : tokens, at });
      if (buckets.size > maxKeys) buckets.delete(buckets.keys().next().value);
      return allowed;
    },
  };
}
