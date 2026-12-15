export type GlassesStandbySteps = {
  hold: () => Promise<void>;
  release: () => Promise<void>;
  setTimer: (run: () => void, ms: number) => unknown;
  clearTimer: (timer: unknown) => void;
};

/**
 * iOS only starts a microphone while the app is open, but lets one that is already recording carry on in the
 * background. So glasses mode keeps a discarded recording running between calls, and a temple tap with the phone in a
 * pocket only has to move it to the glasses. It stops after `limit` in the background without a call, and starts again
 * the next time Milagre is open. Dictation and calls inside Milagre end it too, so it is started again as the app leaves
 * the screen, while iOS still allows it.
 */
export function createGlassesStandby(steps: GlassesStandbySteps, initial: { active: boolean; limitMs: number | null }) {
  let { active, limitMs } = initial;
  let wanted = false;
  let held = false;
  let calling = false;
  let timer: unknown = null;
  let chain: Promise<void> = Promise.resolve();

  const disarm = () => {
    if (timer !== null) steps.clearTimer(timer);
    timer = null;
  };
  const queue = (step: () => Promise<void>) => {
    chain = chain.then(step).catch(() => {});
    return chain;
  };
  const hold = () =>
    queue(async () => {
      if (!wanted || calling) return;
      try {
        await steps.hold();
        held = true;
      } catch {
        held = false;
      }
    });
  const rest = () =>
    queue(async () => {
      if (active || calling || !held) return;
      held = false;
      await steps.release();
    });
  const arm = () => {
    disarm();
    if (!wanted || active || calling || limitMs === null) return;
    timer = steps.setTimer(() => {
      timer = null;
      void rest();
    }, limitMs);
  };

  return {
    get canListen() {
      return active || held;
    },
    start() {
      wanted = true;
      arm();
      return hold();
    },
    stop() {
      wanted = false;
      calling = false;
      held = false;
      disarm();
    },
    callStarted() {
      calling = true;
      disarm();
      return chain;
    },
    callEnded() {
      calling = false;
      arm();
      return hold();
    },
    setActive(next: boolean) {
      if (next === active) return;
      active = next;
      arm();
      if (!active || !held) void hold();
    },
    setLimit(next: number | null) {
      if (next === limitMs) return;
      limitMs = next;
      arm();
    },
  };
}

export type GlassesStandby = ReturnType<typeof createGlassesStandby>;
