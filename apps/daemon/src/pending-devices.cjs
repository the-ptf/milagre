const MAX_PENDING_DEVICES = 4;
const MAX_ASKED = 256;
const NOT_WAITING = "That device is no longer waiting. Ask it to pair again.";
const SAME_CODE = "Two devices show that code. Use the key from milagre devices pending.";

function pendingEntry(pending, keyOrCode) {
  const code = typeof keyOrCode === "string" ? keyOrCode.replace(/\s/g, "") : "";
  const byCode = /^\d{6}$/.test(code) ? [...pending.values()].filter((item) => item.code === code) : [];
  if (byCode.length > 1) throw new Error(SAME_CODE);
  const entry = byCode[0] ?? pending.get(keyOrCode);
  if (!entry) throw new Error(NOT_WAITING);
  return entry;
}

/**
 * The devices waiting for their owner's Allow. A key keeps the kind it first asked as until its owner decides or the
 * pairing window reopens, so a decision always grants the kind the owner was shown. Each kind has its own four places.
 */
function createPendingDevices({ now, until, onPending }) {
  const pending = new Map();
  const askedAs = new Map();
  const list = () => [...pending.values()].map(({ key, name, kind, code, at }) => ({ key, name, kind, code, at }));
  function changed() {
    try {
      onPending(list());
    } catch {}
  }
  function noRoomFor(key, kind) {
    const asked = askedAs.get(key);
    if (asked ? asked !== kind : askedAs.size >= MAX_ASKED) return true;
    pending.get(key)?.settle("dropped");
    return [...pending.values()].filter((item) => item.kind === kind).length >= MAX_PENDING_DEVICES;
  }
  function awaitAllow({ key, name = null, kind = "computer", code = null, signal, waiting }) {
    return new Promise((resolve) => {
      if (signal?.aborted) return resolve("dropped");
      const left = until() - now();
      if (left <= 0) return resolve("expired");
      if (noRoomFor(key, kind)) return resolve("busy");
      const entry = { key, name, kind, code, at: now(), settle };
      const timer = setTimeout(() => settle("expired"), left);
      const onAbort = () => settle("dropped");
      signal?.addEventListener("abort", onAbort, { once: true });
      function settle(verdict) {
        if (pending.get(key) !== entry) return;
        pending.delete(key);
        if (verdict === "allowed" || verdict === "denied") askedAs.delete(key);
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        changed();
        resolve(verdict);
      }
      askedAs.set(key, kind);
      pending.set(key, entry);
      try {
        waiting?.();
      } catch {
        settle("dropped");
        return;
      }
      changed();
    });
  }
  function answer(keyOrCode, verdict) {
    pendingEntry(pending, keyOrCode).settle(verdict);
    return list();
  }
  return {
    awaitAllow,
    list,
    allow: (keyOrCode) => answer(keyOrCode, "allowed"),
    deny: (keyOrCode) => answer(keyOrCode, "denied"),
    reopen: () => askedAs.clear(),
    dropAll() {
      for (const entry of Array.from(pending.values())) entry.settle("dropped");
    },
  };
}

module.exports = { createPendingDevices };
