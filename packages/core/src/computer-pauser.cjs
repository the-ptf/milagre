const WINDOW_MS = 30_000;
const EASED_BY = 10;
const MIN_CORE_PERCENT = 10;
const PAUSABLE = new Set(["terminal", "server"]);

/**
 * The automatic pause: when the processor averages at or above `pauseCpu` over 30 s, the busiest Terminal or dev server
 * that is not in view is paused (SIGSTOP), or with `pauseAction: "stop"` closed for good through `stop`, one every 30 s while it stays there. What it paused resumes once the average
 * is 10 points under the limit for 30 s, when the setting goes off, or as soon as its Chat comes into view. Only what it
 * paused itself, or what `adopt` hands back from `remember` after a host restart, is resumed; one the person paused by hand stays paused. A Chat with a turn running is never touched.
 */
function createComputerPauser({ settings, cpu, items, pause, stop, focused = () => [], remember = () => {}, now = Date.now, windowMs = WINDOW_MS }) {
  const ours = new Map();
  const changed = () => remember([...ours].map(([id, pids]) => ({ id, pids })));
  let samples = [];
  let lastPause = -Infinity;
  let easedSince = null;

  const average = () => (samples.length ? samples.reduce((sum, sample) => sum + sample.value, 0) / samples.length : null);
  const resume = async (ids) => {
    for (const id of ids) {
      ours.delete(id);
      await pause({ id, paused: false }).catch(() => {});
    }
    changed();
    return ids;
  };

  return {
    async tick() {
      const { autoPause, pauseCpu, pauseAction } = settings();
      if (!autoPause) {
        samples = [];
        easedSince = null;
        return ours.size ? { resumed: await resume([...ours.keys()]) } : null;
      }
      const list = await items();
      const alive = new Set(list.map((item) => item.id));
      const before = ours.size;
      for (const id of ours.keys()) if (!alive.has(id)) ours.delete(id);
      if (ours.size !== before) changed();
      const inView = new Set(focused());
      const seen = list.filter((item) => ours.has(item.id) && inView.has(item.chatId)).map((item) => item.id);
      const back = seen.length ? await resume(seen) : [];

      const value = await cpu();
      if (value === null) return back.length ? { resumed: back } : null;
      samples = [...samples.filter((sample) => now() - sample.at < windowMs), { at: now(), value }];
      const first = samples[0].at;
      const mean = average();
      const full = now() - first >= windowMs * 0.8;

      if (full && mean >= pauseCpu) {
        easedSince = null;
        if (now() - lastPause < windowMs) return back.length ? { resumed: back } : null;
        const target = list
          .filter((item) => PAUSABLE.has(item.kind) && !item.paused && !item.running && !inView.has(item.chatId) && item.cpu >= MIN_CORE_PERCENT)
          .sort((a, b) => b.cpu - a.cpu)[0];
        if (!target) return back.length ? { resumed: back } : null;
        lastPause = now();
        if (pauseAction === "stop") {
          const [result] = (await stop({ ids: [target.id] }))?.results ?? [];
          const done = result?.state === "ok" || result?.state === "forced";
          return done ? { stopped: [target.id], ...(back.length ? { resumed: back } : {}) } : back.length ? { resumed: back } : null;
        }
        await pause({ id: target.id, paused: true });
        ours.set(target.id, target.pids);
        changed();
        return { paused: [target.id], ...(back.length ? { resumed: back } : {}) };
      }
      if (ours.size && full && mean <= pauseCpu - EASED_BY) {
        easedSince ??= now();
        if (now() - easedSince >= windowMs) {
          easedSince = null;
          return { resumed: [...back, ...(await resume([...ours.keys()]))] };
        }
      } else easedSince = null;
      return back.length ? { resumed: back } : null;
    },
    paused: () => [...ours.keys()],
    adopt(entries) {
      for (const { id, pids } of entries) ours.set(id, pids);
      changed();
    },
  };
}

module.exports = { createComputerPauser };
