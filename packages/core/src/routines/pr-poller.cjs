const crypto = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const { diffSnapshots } = require("./pull-request-watch.cjs");
const { ghMessage } = require("../pull-request-review.cjs");

const MINUTE_MS = 60_000;
const MAX_DELAY_MS = 15 * MINUTE_MS;

const isComment = (id) => id.startsWith("comment:");
const sha1 = (value) => crypto.createHash("sha1").update(value).digest("hex");
const record = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});

function eventOf(routine, handing, kept, next, at) {
  const { repo, number } = routine.trigger;
  const ids = handing.map((change) => change.id).toSorted();
  const counts = ids.map((id) => kept.attempts[id] ?? 0).join(",");
  return {
    kind: "pull-request",
    key: `pr:${repo}#${number}:${sha1(`${ids.join("\n")}:${counts}:${at}`)}`,
    summary: handing.map((change) => change.text).join("\n"),
    changes: handing,
    branch: next.headRef,
  };
}

/**
 * `read({ repo, number, settings })` resolves the PR's snapshot (see readPullRequestSnapshot) and throws on a gh failure.
 * `onChange` runs when a Routine ended or its lastError changed. `now` is the runtime's clock; it and the timers are
 * injected for tests.
 */
function createPullRequestPoller({
  store,
  scheduler,
  read,
  onChange = () => {},
  onSnapshot = () => {},
  completedTrays = () => [],
  now = Date.now,
  setTimeout: setTimer = setTimeout,
  clearTimeout: clearTimer = clearTimeout,
}) {
  const states = new Map();
  let running = false;

  const live = (routine) => Boolean(routine && routine.enabled && !routine.completedAt && routine.trigger.kind === "pull-request");
  const watched = () => (running ? [...store.list().filter(live), ...completedTrays()] : []);
  const baseOf = (routine) => routine.trigger.settings.intervalMinutes * MINUTE_MS;

  function drop(id) {
    const state = states.get(id);
    if (!state) return;
    clearTimer(state.timer);
    states.delete(id);
  }

  function schedule(id, state, ms) {
    clearTimer(state.timer);
    state.timer = setTimer(() => {
      state.timer = null;
      return pollNow(id);
    }, ms);
    state.timer?.unref?.();
  }

  function sync() {
    const wanted = new Map(watched().map((routine) => [routine.id, routine]));
    for (const id of states.keys()) if (!wanted.has(id)) drop(id);
    for (const id of wanted.keys()) {
      if (states.has(id)) continue;
      const state = { timer: null, delay: null, polling: false };
      states.set(id, state);
      schedule(id, state, 0);
    }
  }

  function standing(next, settings) {
    const clean = { ...next, failingChecks: [], mergeable: "MERGEABLE", mergeState: "CLEAN", behindBy: 0 };
    return diffSnapshots(clean, next, settings).changes.filter((change) => !isComment(change.id));
  }

  function decide(routine, stored, next, at, pending = false) {
    const settings = routine.trigger.settings;
    const { changes: fresh, stop } = diffSnapshots(stored?.snapshot ?? null, next, settings);
    if (stop === "closed") return { stop };

    const head = next.headOid ?? "";
    const pushedSince = (entry) => entry.head !== head;
    const remaining = standing(next, settings);
    const present = new Set(remaining.map((change) => change.id));
    const handed = {};
    const attempts = {};
    for (const [id, entry] of Object.entries(record(stored?.handed))) {
      const kept = present.has(id) || (id.startsWith("check:") && next.pendingChecks > 0);
      if (!kept || !entry || typeof entry !== "object") continue;
      handed[id] = entry;
      if (Number.isFinite(stored?.attempts?.[id])) attempts[id] = stored.attempts[id];
    }

    const handing = [...fresh];
    const ids = new Set(fresh.map((change) => change.id));
    const repeated = [];
    for (const change of fresh) {
      if (isComment(change.id) || attempts[change.id] === undefined || !pushedSince(handed[change.id])) continue;
      repeated.push(change.id);
      attempts[change.id] += 1;
    }
    for (const change of remaining) {
      const since = handed[change.id];
      if (ids.has(change.id) || since === undefined) continue;
      if (!pushedSince(since)) continue;
      if (routine.lastRunAt === undefined || !(routine.lastRunAt > since.at)) continue;
      handing.push(change);
      repeated.push(change.id);
      attempts[change.id] = (attempts[change.id] ?? 0) + 1;
    }
    const cap = settings.stopAfterFailures;
    if (cap?.on && repeated.some((id) => attempts[id] >= cap.times)) return { stop: "failures" };
    if (stop && handing.length === 0 && !pending) return { stop };

    for (const change of handing) {
      if (isComment(change.id)) continue;
      handed[change.id] = { at, head };
      attempts[change.id] ??= 0;
    }
    return { handing, kept: { snapshot: next, attempts, handed } };
  }

  function setError(routine, message) {
    if ((routine.lastError ?? null) === message) return;
    store.setLastError(routine.id, message);
    onChange();
  }

  async function pollNow(id) {
    const state = states.get(id);
    if (!running || !state || state.polling) return;
    const before = store.get(id);
    const trayOnly = before?.completedReason === "green";
    const saveOnly = before?.completedReason === "merged";
    if (!live(before) && !trayOnly && !saveOnly) return void drop(id);
    state.polling = true;
    clearTimer(state.timer);
    state.timer = null;
    const base = baseOf(before);
    const current = () => running && states.get(id) === state;
    try {
      if (saveOnly) {
        try {
          onSnapshot(before, null, true);
          sync();
        } catch (error) {
          console.warn(`[routines] could not save the merge of ${id}`, error);
        }
        return;
      }
      const { repo, number, settings } = before.trigger;
      let next = null;
      try {
        next = await read({ repo, number, settings });
      } catch (error) {
        if (!current()) return;
        state.delay = Math.min((state.delay ?? base) * 2, Math.max(MAX_DELAY_MS, base));
        console.warn(`[routines] pull request poll of ${id} failed`, error?.message ?? error);
        try {
          if (trayOnly) onSnapshot(before, null, true);
          else setError(store.get(id) ?? before, ghMessage(error));
        } catch (storeError) {
          console.warn("[routines] could not record a pull request poll error", storeError);
        }
      }
      if (next) {
        if (!current()) return;
        state.delay = base;
        try {
          const routine = store.get(id);
          if (trayOnly) {
            if (routine?.completedReason === "green") onSnapshot(routine, next, true);
            sync();
            return;
          }
          if (!live(routine)) return sync();
          const at = now();
          const previous = store.prSnapshot(id);
          const decision = decide(routine, previous, next, at, store.hasPending(id));
          if (decision.stop) {
            if (decision.stop === "green") onSnapshot(routine, next, true);
            store.complete(id, decision.stop === "closed" && next.state === "MERGED" ? "merged" : decision.stop);
            sync();
            onChange();
            return;
          }
          const { handing, kept } = decision;
          // Handed over before the snapshot moves on: a crash in between hands the same changes over again, perhaps as
          if (handing.length) scheduler.enqueueEvents([{ at, routineId: id, event: eventOf(routine, handing, kept, next, at) }]);
          store.setPrSnapshot(id, kept);
          if (routine.angelo || !isDeepStrictEqual(previous?.snapshot, next)) onSnapshot(routine, next, false);
          setError(routine, null);
        } catch (error) {
          console.warn(`[routines] pull request poll of ${id} could not be applied`, error?.message ?? error);
        }
      }
    } finally {
      state.polling = false;
      if (current()) schedule(id, state, state.delay ?? base);
    }
  }

  return {
    start() {
      if (running) return;
      running = true;
      sync();
    },
    stop() {
      running = false;
      for (const id of states.keys()) drop(id);
    },
    sync,
    pollNow,
  };
}

module.exports = { createPullRequestPoller };
