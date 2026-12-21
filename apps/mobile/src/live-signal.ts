import type { LiveOptions, LiveSignal } from "./live.ts";

type LiveClient = { live(path: string, options: Pick<LiveOptions, "onSignal" | "onStatus">): { close(): void } };

/** Calls `read` on each `signal` from the computer, and when a dropped connection is back. */
export function watchSignal(client: LiveClient, signal: LiveSignal, read: () => void, onStatus?: (up: boolean) => void) {
  let down = false;
  return client.live("", {
    onSignal: (heard) => {
      if (heard === signal) read();
    },
    onStatus: (up) => {
      onStatus?.(up);
      if (up && down) read();
      down = !up;
    },
  });
}

/** Runs one `read` at a time: a refresh asked for during one reads once more after it. */
export function oneAtATime(read: () => Promise<void>) {
  let reading: Promise<void> | null = null;
  let again = false;
  const repeat = () => {
    again = true;
  };
  const run = async () => {
    try {
      do {
        again = false;
        await read();
      } while (again);
    } finally {
      reading = null;
    }
  };
  return {
    repeat,
    refresh(): Promise<void> {
      if (reading) repeat();
      return (reading ??= run());
    },
  };
}
