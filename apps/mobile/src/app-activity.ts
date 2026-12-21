import { AppState, type AppStateStatus } from "react-native";

export const appActive = () => AppState.currentState === "active";

export function onAppState(listener: (state: AppStateStatus) => void) {
  const subscription = AppState.addEventListener("change", listener);
  return () => subscription.remove();
}

export const onAppActive = (run: () => void) =>
  onAppState((state) => {
    if (state === "active") run();
  });

export const watchAppActive = (listener: (active: boolean) => void) => onAppState((state) => listener(state === "active"));

/** Hears the app come to the front (true) and go to the background (false), not the moments in between. */
export const appForeground = {
  subscribe: (listener: (active: boolean) => void) =>
    onAppState((state) => {
      if (state === "active") listener(true);
      else if (state === "background") listener(false);
    }),
};

/** Runs `work` now, every `ms` and on each change of the app's state, until stopped. */
export function repeatWork(work: () => unknown, ms: number) {
  void work();
  const timer = setInterval(() => void work(), ms);
  const unwatch = onAppState(() => void work());
  return () => {
    clearInterval(timer);
    unwatch();
  };
}

/** Repeats `read` while the app is in front, one at a time. `live` turns false once stopped. */
export function pollReads(read: (live: () => boolean) => Promise<void>, ms: number) {
  let live = true;
  let busy = false;
  const run = async () => {
    if (!appActive() || !live || busy) return;
    busy = true;
    try {
      await read(() => live);
    } finally {
      busy = false;
    }
  };
  const stopRepeating = repeatWork(run, ms);
  return {
    run,
    stop() {
      live = false;
      stopRepeating();
    },
  };
}
