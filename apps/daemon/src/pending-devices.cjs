const MAX_PENDING_DEVICES = 4;
const MAX_ASKED = 256;
const REDIAL_MS = 30_000;
const NOT_WAITING = "That device is no longer waiting. Ask it to pair again.";

function pendingEntry(pending, keyOrCode) {
  const code = typeof keyOrCode === "string" ? keyOrCode.replace(/\s/g, "") : "";
  const byCode = /^\d{6}$/.test(code) ? [...pending.values()].find((item) => item.code === code) : undefined;
  const entry = byCode ?? pending.get(keyOrCode);
  if (!entry) throw new Error(NOT_WAITING);
  return entry;
}

/**
 * The devices waiting for their owner's Allow. A key keeps the kind it first asked as, and a code the key that first
 * showed it, until its owner denies it or a reopened pairing window finds the request gone, so a decision always grants
 * the key and kind the owner was shown, also to a redial while the allowed key is still saving. A key that was just saved drops its other waiting request (`drop`), so a removal
 * can't be undone by allowing a redial that queued while it saved. Each kind has its own four places and its own history.
 * A phone that hangs up keeps its request for `redialMs`: its redial takes over the wait without the owner's prompt
 * changing, and Allow counts even between dials. A computer's request ends with its connection.
 */
function createPendingDevices({ now, until, onPending, redialMs = REDIAL_MS }) {
  const pending = new Map();
  const askedAs = new Map();
  const list = () => [...pending.values()].map(({ key, name, kind, code, at }) => ({ key, name, kind, code, at }));
  function changed() {
    try {
      onPending(list());
    } catch {}
  }
  function noRoomFor(key, kind, code) {
    const asked = askedAs.get(key);
    if (asked ? asked.kind !== kind : [...askedAs.values()].filter((item) => item.kind === kind).length >= MAX_ASKED) return true;
    if (code && [...askedAs].some(([other, item]) => other !== key && item.code === code)) return true;
    pending.get(key)?.settle("dropped");
    return [...pending.values()].filter((item) => item.kind === kind).length >= MAX_PENDING_DEVICES;
  }
  function awaitAllow({ key, name = null, kind = "computer", code = null, signal, waiting }) {
    return new Promise((resolve) => {
      if (signal?.aborted) return resolve("dropped");
      const left = until() - now();
      if (left <= 0) return resolve("expired");
      const current = pending.get(key);
      const redial = kind === "phone" && current?.kind === kind && current.code === code && current.name === name;
      if (!redial && noRoomFor(key, kind, code)) return resolve("busy");
      const entry = redial ? current : hold({ key, name, kind, code }, left);
      entry.wait(resolve, signal);
      try {
        waiting?.();
      } catch {
        entry.settle("dropped");
        return;
      }
      if (!redial) changed();
    });
  }
  function hold(request, left) {
    const { key, kind, code } = request;
    let release = () => {};
    let answerWaiter;
    const entry = {
      ...request,
      at: now(),
      wait(resolve, signal) {
        release();
        answerWaiter?.("dropped");
        answerWaiter = resolve;
        let redialTimer;
        const onAbort = () => {
          if (kind === "phone") redialTimer = setTimeout(() => settle("dropped"), redialMs);
          else settle("dropped");
        };
        signal?.addEventListener("abort", onAbort, { once: true });
        release = () => {
          clearTimeout(redialTimer);
          signal?.removeEventListener("abort", onAbort);
        };
      },
      settle,
    };
    const timer = setTimeout(() => settle("expired"), left);
    function settle(verdict) {
      if (pending.get(key) !== entry) return;
      pending.delete(key);
      if (verdict === "denied") askedAs.delete(key);
      clearTimeout(timer);
      release();
      changed();
      answerWaiter(verdict);
    }
    askedAs.set(key, { kind, code });
    pending.set(key, entry);
    return entry;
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
    drop: (key) => pending.get(key)?.settle("dropped"),
    reopen() {
      for (const key of askedAs.keys()) if (!pending.has(key)) askedAs.delete(key);
    },
    dropAll() {
      for (const entry of Array.from(pending.values())) entry.settle("dropped");
    },
  };
}

module.exports = { createPendingDevices };
