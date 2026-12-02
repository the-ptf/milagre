const HYSTERESIS_MS = 30_000;
const DISK_COOLDOWN_MS = 10 * 60_000;

/**
 * The automatic part: past the Clean up threshold for 30 s straight, with automatic clean up on, stop what is idle. It asks
 * again every 30 s while memory stays past it, so a Chat whose turn ends meanwhile is picked up; a running turn is never
 * touched because only idle items are asked for. `tick` is called on a timer and carries no clock of its own.
 */
function createComputerPolicy({
  settings,
  percent,
  free,
  diskFreeGb = async () => null,
  cleanCaches = async () => null,
  now = Date.now,
  hysteresisMs = HYSTERESIS_MS,
}) {
  let since = null;
  let cleaning = false;
  let diskSince = null;
  let diskCleanedAt = -Infinity;
  async function disk() {
    const { diskAuto, diskFloor } = settings();
    const left = diskAuto ? await diskFreeGb() : null;
    if (left === null || left >= diskFloor) {
      diskSince = null;
      return;
    }
    diskSince ??= now();
    if (now() - diskSince < hysteresisMs || now() - diskCleanedAt < DISK_COOLDOWN_MS) return;
    diskCleanedAt = now();
    await cleanCaches();
  }
  return {
    async tick() {
      await disk();
      const { autoClean, cleanup } = settings();
      const used = autoClean ? await percent() : null;
      if (used === null || used < cleanup) {
        since = null;
        return null;
      }
      since ??= now();
      if (cleaning || now() - since < hysteresisMs) return null;
      cleaning = true;
      try {
        return await free();
      } finally {
        cleaning = false;
        since = now();
      }
    },
  };
}

module.exports = { createComputerPolicy, HYSTERESIS_MS };
