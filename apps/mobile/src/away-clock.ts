/** Away this long, what the app showed about a computer is no longer known: its sockets were closed and it may have changed. */
export const UNCONFIRMED_AFTER = 60 * 1000;

/**
 * Counts the app's trips out of the foreground: iOS closes the phone's sockets there, so a read on its way when the app
 * left proves nothing about the computer. `change` says whether a return to the foreground came after long enough away.
 */
export function awayClock(now: () => number) {
  let departures = 0;
  let leftAt = Infinity;
  return {
    get departures() {
      return departures;
    },
    change(foreground: boolean): boolean {
      if (foreground) return now() - leftAt >= UNCONFIRMED_AFTER;
      departures++;
      leftAt = now();
      return false;
    },
  };
}
