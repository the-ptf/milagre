export type LiveSignal =
  | "btw"
  | "runs"
  | "project"
  | "accounts"
  | "links"
  | "mcp"
  | "routines"
  | "usage"
  | "token-usage"
  | "keybindings"
  | "pulls"
  | "pr-list"
  | "library"
  | "orchestrator"
  | "provider-updates"
  | "secrets";
export const isLiveSignal = (type: unknown): type is LiveSignal =>
  type === "btw" ||
  type === "runs" ||
  type === "project" ||
  type === "accounts" ||
  type === "links" ||
  type === "mcp" ||
  type === "routines" ||
  type === "usage" ||
  type === "token-usage" ||
  type === "keybindings" ||
  type === "pulls" ||
  type === "pr-list" ||
  type === "library" ||
  type === "orchestrator" ||
  type === "provider-updates" ||
  type === "secrets";
type LiveEvents = { open: unknown; message: { data?: unknown }; error: { message?: string }; close: unknown };
export type LiveSocket = {
  addEventListener<K extends keyof LiveEvents>(type: K, listener: (event: LiveEvents[K]) => void): void;
  close(code?: number, reason?: string): void;
};
export type Timers = { setTimeout: (fn: () => void, ms: number) => unknown; clearTimeout: (id: unknown) => void };
export type LiveOptions = {
  onSignal: (signal: LiveSignal) => void;
  onStatus: (open: boolean) => void;
  create?: (url: string, headers: Record<string, string>) => LiveSocket;
  timers?: Timers;
  random?: () => number;
};
export type Live = { close(): void };

/** React Native's WebSocket always sends an Origin; the bridge accepts this one and refuses every web page's. */
export const LIVE_ORIGIN = "milagre-app://phone";
const BACKOFF = [1000, 2000, 5000, 10000, 30000];
const UNSUPPORTED = 5 * 60_000;
const SILENCE = 60_000;
const defaultTimers: Timers = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>) };
// React Native's WebSocket takes headers as a third argument; a browser's does not.
const nativeSocket = (url: string, headers: Record<string, string>) =>
  new (WebSocket as unknown as new (url: string, protocols: undefined, options: { headers: Record<string, string> }) => LiveSocket)(url, undefined, {
    headers,
  });

export function openLive(
  url: string,
  headers: Record<string, string>,
  { onSignal, onStatus, create = nativeSocket, timers = defaultTimers, random = Math.random }: LiveOptions,
): Live {
  let socket: LiveSocket | null = null;
  let retry: unknown;
  let silence: unknown;
  let failures = 0;
  let closed = false;
  let unsupported = false;
  let up = false;
  const quiet = () => {
    timers.clearTimeout(silence);
    silence = timers.setTimeout(() => {
      const dead = socket;
      dead?.close();
      if (dead) lost(dead);
    }, SILENCE);
  };
  function lost(from: LiveSocket) {
    if (from !== socket || closed) return;
    socket = null;
    timers.clearTimeout(silence);
    if (up) {
      up = false;
      onStatus(false);
    }
    const wait = unsupported ? UNSUPPORTED : (BACKOFF[Math.min(failures, BACKOFF.length - 1)] ?? 30000);
    failures++;
    unsupported = false;
    retry = timers.setTimeout(connect, wait * (0.8 + 0.4 * random()));
  }
  function connect() {
    if (closed) return;
    let next: LiveSocket;
    try {
      next = create(url, { ...headers, Origin: LIVE_ORIGIN });
    } catch {
      failures++;
      retry = timers.setTimeout(connect, UNSUPPORTED);
      return;
    }
    socket = next;
    next.addEventListener("open", () => {
      if (next !== socket) return;
      failures = 0;
      up = true;
      quiet();
      onStatus(true);
    });
    next.addEventListener("message", (event) => {
      if (next !== socket) return;
      quiet();
      let type: unknown;
      try {
        type = JSON.parse(String(event.data)).type;
      } catch {
        return;
      }
      if (isLiveSignal(type)) onSignal(type);
    });
    next.addEventListener("error", (event) => {
      if (/\b404\b/.test(event?.message ?? "")) unsupported = true;
      lost(next);
    });
    next.addEventListener("close", () => lost(next));
  }
  connect();
  return {
    close() {
      closed = true;
      timers.clearTimeout(retry);
      timers.clearTimeout(silence);
      const last = socket;
      socket = null;
      last?.close(1000);
    },
  };
}

const PROJECT_RETRY_MS = 1000;
const PROJECT_RETRY_MAX_MS = 8000;
const RESUME_RETRY_MS = 1500;

export type SyncOptions = {
  connect: (options: Pick<LiveOptions, "onSignal" | "onStatus">) => Live;
  snapshot: () => Promise<void>;
  runs: () => Promise<void>;
  watchRuns?: (listener: () => void) => () => void;
  accounts?: () => void;
  links?: () => void;
  pulls?: () => void;
  prList?: () => void;
  library?: () => void;
  onError: (error: Error) => void;
  active: () => boolean;
  watchActive: (listener: (active: boolean) => void) => () => void;
  pollDelay: () => number;
  timers?: Timers;
  skipInitialPull?: boolean;
  /** Asks for a fresh pull when a read made outside this loop failed, such as the open that restores a saved Chat. */
  watchRetry?: (listener: () => void) => () => void;
};

export function syncProject({
  connect,
  snapshot,
  runs,
  watchRuns,
  accounts,
  links,
  pulls,
  prList,
  library,
  onError,
  active,
  watchActive,
  pollDelay,
  timers = defaultTimers,
  skipInitialPull = false,
  watchRetry,
}: SyncOptions) {
  let skipFirstStatus = skipInitialPull;
  let stopped = false;
  let open = false;
  let live: Live | null = null;
  let poll: unknown;
  let pending: LiveSignal | null = null;
  let fetching = false;
  let retry: unknown;
  let failures = 0;
  // Counts the trips to the background: iOS closes the phone's sockets there, so a fetch on its way when the app left
  let departures = 0;
  let resumed = false;
  let resumeRetry: unknown;
  function retryLater() {
    timers.clearTimeout(retry);
    if (stopped || !open) return;
    retry = timers.setTimeout(() => void pull("project"), Math.min(PROJECT_RETRY_MS * 2 ** failures, PROJECT_RETRY_MAX_MS));
    failures++;
  }
  async function pull(kind: LiveSignal) {
    pending = pending === "project" || kind === "project" ? "project" : "runs";
    if (fetching) return;
    fetching = true;
    try {
      // oxlint-disable-next-line no-unmodified-loop-condition -- the returned stop function sets stopped, and watcher events set pending, while the loop awaits
      while (pending && !stopped) {
        const next = pending;
        pending = null;
        const departed = departures;
        try {
          await (next === "project" ? snapshot() : runs());
          if (next === "project") {
            failures = 0;
            resumed = false;
            timers.clearTimeout(retry);
          }
        } catch (error) {
          if (stopped || departed !== departures) continue;
          if (next === "project" && resumed) {
            resumed = false;
            timers.clearTimeout(resumeRetry);
            resumeRetry = timers.setTimeout(() => void pull("project"), RESUME_RETRY_MS);
            continue;
          }
          onError(error as Error);
          if (next === "project") retryLater();
        }
      }
    } finally {
      fetching = false;
    }
  }
  function schedule() {
    timers.clearTimeout(poll);
    if (stopped || open || !active()) return;
    poll = timers.setTimeout(() => {
      void pull("project").finally(schedule);
    }, pollDelay());
  }
  function start() {
    open = false;
    live?.close();
    live = connect({
      onSignal: (signal) => {
        if (stopped) return;
        if (signal === "accounts") accounts?.();
        else if (signal === "links") links?.();
        else if (signal === "pulls") pulls?.();
        else if (signal === "pr-list") prList?.();
        else if (signal === "library") library?.();
        else if (signal === "runs" || signal === "project") void pull(signal);
      },
      onStatus: (next) => {
        if (stopped) return;
        open = next;
        if (open) timers.clearTimeout(poll);
        if (!skipFirstStatus || !open) void pull("project");
        skipFirstStatus = false;
        if (open) links?.();
        if (!open) schedule();
      },
    });
  }
  function background() {
    departures++;
    resumed = false;
    timers.clearTimeout(resumeRetry);
    timers.clearTimeout(poll);
    timers.clearTimeout(retry);
    failures = 0;
    live?.close();
    live = null;
    open = false;
  }
  if (active()) {
    if (!skipInitialPull) void pull("project");
    start();
    schedule();
  }
  const unwatch = watchActive((foreground) => {
    if (stopped) return;
    if (!foreground) {
      background();
      return;
    }
    resumed = true;
    skipFirstStatus = false;
    void pull("project");
    start();
    schedule();
  });
  const unwatchRuns = watchRuns?.(() => {
    if (!stopped && active()) void pull("runs");
  });
  const unwatchRetry = watchRetry?.(() => {
    if (!stopped && active()) void pull("project");
  });
  return () => {
    stopped = true;
    unwatchRuns?.();
    unwatchRetry?.();
    unwatch();
    background();
  };
}
