const HOLD_MS = 1500;
const BACKGROUND_PATHS = new Set(["/chat-lists", "/attention", "/inbox"]);
const BACKGROUND_CALLS = new Set([
  "agent:cli-status",
  "agent:models",
  "agent:provider-updates",
  "artifact:list",
  "babysit:status",
  "browser:list",
  "canvas:links",
  "chat-documents:list",
  "chat:btw-read",
  "chat:ports",
  "chats:home",
  "context:settings:read",
  "keybindings:read",
  "linear:enabled:read",
  "linear:status",
  "link:list",
  "orchestrator:computers",
  "orchestrator:read",
  "phone:routes",
  "project:recent",
  "project:registry",
  "routines:enabled:read",
  "routines:list",
  "simulator:list",
  "skills:list",
  "terminal:list",
  "worktree:pull-request",
  "worktree:pull-requests",
]);

/** What names a read the open Chat can be drawn without, or undefined when the request must go now. */
export function backgroundRead(route: string, body: unknown): string | undefined {
  if (route === "/rpc") {
    const { method = "", args } = (body ?? {}) as { method?: string; args?: unknown[] };
    return BACKGROUND_CALLS.has(method) ? JSON.stringify([method, args]) : undefined;
  }
  return body === undefined && BACKGROUND_PATHS.has(route.split("?")[0]!) ? route : undefined;
}

/**
 * Lets the reads that draw a Chat go before the rest of its screen's. A phone's requests share one connection and 16
 * places on its computer, so around 50 small reads sent with them made the Chat wait. A read waits
 * `holdMs` at most, however many Chats open meanwhile, and one asked for twice while it waits is sent once.
 */
export function createReadGate(holdMs = HOLD_MS) {
  let opening = 0;
  const held = new Map<string, { answer: Promise<unknown>; go: () => void }>();
  let longest: ReturnType<typeof setTimeout> | undefined;
  const release = () => {
    clearTimeout(longest);
    const waiting = [...held.values()];
    held.clear();
    for (const { go } of waiting) go();
  };
  return {
    first<T>(work: Promise<T>): Promise<T> {
      opening++;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (--opening === 0) release();
      };
      const timer = setTimeout(finish, holdMs);
      void work.then(finish, finish);
      return work;
    },
    send<T>(name: string | undefined, work: () => Promise<T>): Promise<T> {
      if (!opening || name === undefined) return work();
      let waiting = held.get(name);
      if (!waiting) {
        if (!held.size) longest = setTimeout(release, holdMs);
        let go!: () => void;
        const turn = new Promise<void>((resolve) => {
          go = resolve;
        });
        waiting = { answer: turn.then(work), go };
        held.set(name, waiting);
      }
      return waiting.answer as Promise<T>;
    },
  };
}
