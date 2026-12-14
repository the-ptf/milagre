export type Reachability = "online" | "checking" | "offline";

export type ProbeOptions = {
  tries?: number;
  pauseMs?: number;
  /** Counts the app's trips out of the foreground: iOS closes its sockets there, so a failure across one proves nothing. */
  departures: () => number;
  foreground: () => boolean;
  sleep?: (ms: number) => Promise<void>;
};

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Offline only after every try failed while the app stayed in front; a try cut off by the background stays "checking". */
export async function probeReach(
  ask: () => Promise<unknown>,
  { tries = 2, pauseMs = 1500, departures, foreground, sleep = pause }: ProbeOptions,
): Promise<Reachability> {
  for (let attempt = 1; ; attempt++) {
    const departed = departures();
    try {
      await ask();
      return "online";
    } catch {
      if (departed !== departures() || !foreground()) return "checking";
      if (attempt >= tries) return "offline";
    }
    await sleep(pauseMs);
    if (!foreground()) return "checking";
  }
}

/** What to show for a computer while it is checked again: an old "offline" is not known any more. */
export function doubtedReach(shown: Reachability | undefined): Reachability {
  return shown === "online" ? "online" : "checking";
}
