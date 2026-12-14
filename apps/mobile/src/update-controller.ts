export type UpdateState = {
  status: "idle" | "disabled" | "checking" | "up-to-date" | "check-error" | "downloading" | "ready" | "restarting" | "error";
  error: string;
  updateId?: string;
};
export type FoundUpdate = { id: string; download: () => Promise<boolean> };
type Dependencies = {
  enabled: boolean;
  runningUpdateId?: string | null;
  check: () => Promise<FoundUpdate | null>;
  reload: () => Promise<unknown>;
  now?: () => number;
};

/** Foreground checks download in the background; applying an update always needs a tap. */
export function createUpdateController({ enabled, runningUpdateId, check, reload, now = Date.now }: Dependencies) {
  let state: UpdateState = { status: enabled ? "idle" : "disabled", error: "" };
  let inFlight: Promise<void> | null = null;
  let lastCheck = -Infinity;
  const listeners = new Set<() => void>();
  const applying = () => state.status === "restarting";
  function publish(status: UpdateState["status"], error = "", updateId = state.updateId) {
    if (state.status === status && state.error === error && state.updateId === updateId) return;
    state = { status, error, updateId };
    listeners.forEach((listener) => listener());
  }
  function refresh(force = false): Promise<void> {
    if (!enabled) return Promise.resolve();
    if (inFlight) return inFlight;
    if (applying()) return Promise.resolve();
    if (!force && now() - lastCheck < 60000) return Promise.resolve();
    lastCheck = now();
    const ready = state.status === "ready";
    if (!ready) publish("checking");
    inFlight = (async () => {
      try {
        const found = await check();
        if (applying()) return;
        if (!found || found.id === runningUpdateId) {
          if (!ready && state.status !== "ready") publish("up-to-date", "", undefined);
          return;
        }
        if (ready && found.id === state.updateId) return;
        publish("downloading", "", found.id);
        const downloaded = await found.download();
        if (applying()) return;
        if (downloaded) publish("ready", "", found.id);
        else publish("error", "Could not download the update. Try again.");
      } catch {
        if (state.status === "ready" || applying()) return;
        if (state.status === "downloading") publish("error", "Could not download the update. Try again.");
        else if (force) publish("check-error", "Could not check for updates. Check your connection and try again.");
        else publish("idle");
      }
    })().finally(() => {
      inFlight = null;
    });
    return inFlight;
  }
  async function install() {
    if (!enabled || state.status !== "ready") return;
    publish("restarting");
    try {
      await reload();
    } catch {
      publish("ready", "Could not apply the update. Try again.");
    }
  }
  return {
    get: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    check: refresh,
    install,
  };
}

export function watchUpdates(
  controller: ReturnType<typeof createUpdateController>,
  environment: {
    active: () => boolean;
    watchActive: (listener: () => void) => () => void;
    schedule: (refresh: () => void, delayMs: number) => () => void;
  },
) {
  let stopped = false;
  const refresh = () => {
    if (!stopped && environment.active()) void controller.check();
  };
  const unsubscribe = environment.watchActive(refresh);
  const unschedule = environment.schedule(refresh, 15 * 60000);
  refresh();
  return () => {
    stopped = true;
    unsubscribe();
    unschedule();
  };
}
