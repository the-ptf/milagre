import type {
  OrchestratorSendOptions,
  OrchestratorVideo,
  OrchestratorMemoryNote,
  OrchestratorMessage,
  OrchestratorSettings,
  OrchestratorSnapshot,
  OrchestratorSendResult,
  OrchestratorTask,
} from "@milagre/shared/orchestrator";
import { keepEqualSnapshot } from "./keep-equal.ts";
import type { LiveOptions, LiveSignal } from "./live.ts";
import { awayClock, UNCONFIRMED_AFTER } from "./away-clock.ts";
const RETRY_MS = 2000;
const RETRY_MAX_MS = 30000;

export type OrchestratorState = {
  snapshot: OrchestratorSnapshot | null;
  /** Settings read by this connection, including successful saves but excluding optimistic edits. */
  savedSettings: OrchestratorSettings | null;
  error: string;
  todaySaveError: string;
  unavailable: boolean;
  /** The computer's Milagre predates the conversation: its snapshot has no messages, so sends would never get a reply. */
  noConversation: boolean;
  loading: boolean;
  /** False while the snapshot is a seed or the app was away a while and no read has confirmed it since: a question its Chats show may be answered already. */
  confirmed: boolean;
};
export type OrchestratorClient = {
  call: <T>(method: string, args: unknown[]) => Promise<T>;
  live: (path: string, options: Pick<LiveOptions, "onSignal" | "onStatus">) => { close(): void };
};
export type AppStateLike = { subscribe: (listener: (active: boolean) => void) => () => void };
export type SettingsPatch = Partial<OrchestratorSettings>;

export const EMPTY_ORCHESTRATOR: OrchestratorState = {
  snapshot: null,
  savedSettings: null,
  error: "",
  todaySaveError: "",
  unavailable: false,
  noConversation: false,
  loading: true,
  confirmed: true,
};
const refused = (failure: unknown) => /not available from mobile|unknown (command|method)|no handler/i.test((failure as Error)?.message ?? "");
const message = (failure: unknown, fallback: string) => (failure instanceof Error && failure.message ? failure.message : fallback);

type Sent = { task: OrchestratorTask | null; message: OrchestratorMessage; after: number };

function withPatches(snapshot: OrchestratorSnapshot, patches: readonly SettingsPatch[], sent: readonly Sent[], gone: ReadonlySet<string>) {
  if (!patches.length && !sent.length && !gone.size) return snapshot;
  const known = new Set(snapshot.tasks.map((task) => task.id));
  const tasks = sent.flatMap((entry) => (entry.task && !known.has(entry.task.id) ? [entry.task] : []));
  return {
    ...snapshot,
    settings: Object.assign({}, snapshot.settings, ...patches),
    tasks: [...snapshot.tasks, ...tasks].filter((task) => !gone.has(task.id)),
    messages: [
      ...snapshot.messages,
      ...sent.filter((entry) => !snapshot.messages.some((listed) => entry.task && listed.taskId === entry.task.id)).map((entry) => entry.message),
    ],
  };
}

const confirmedSnapshot = (value: OrchestratorSnapshot): OrchestratorSnapshot => ({
  ...value,
  messages: Array.isArray(value.messages) ? value.messages : [],
});

const confirmedTasks = (snapshot: OrchestratorSnapshot): OrchestratorSnapshot =>
  snapshot.tasks.some((task) => task.state === "needs-answer")
    ? { ...snapshot, tasks: snapshot.tasks.filter((task) => task.state !== "needs-answer") }
    : snapshot;

const sameState = (a: OrchestratorState, b: OrchestratorState) =>
  a.snapshot === b.snapshot &&
  a.savedSettings === b.savedSettings &&
  a.error === b.error &&
  a.todaySaveError === b.todaySaveError &&
  a.unavailable === b.unavailable &&
  a.noConversation === b.noConversation &&
  a.loading === b.loading &&
  a.confirmed === b.confirmed;

type ReplyTarget = { id: string; text: string };
export type SendOptions = Omit<OrchestratorSendOptions, "replyTo"> & { replyTo?: ReplyTarget };

function outgoing(
  id: string,
  text: string,
  images: number,
  replyTo: ReplyTarget | null,
  call: string | null = null,
  videos: OrchestratorVideo[] = [],
): OrchestratorMessage {
  return { id, role: "user", kind: "text", text, at: Date.now(), taskId: null, images, videos, pending: true, brief: null, replyTo, call };
}

let fallbackIds = 0;

/**
 * `seed` is what another connection to the same computer last read, shown until this one reads its own. Until a read
 * confirms it, and again after the app was away a while, Angelo's questions stay hidden: they may be answered already.
 */
export function createOrchestratorStore(
  client: OrchestratorClient,
  appState: AppStateLike,
  seed: OrchestratorSnapshot | null = null,
  newId: () => string = () => `local-${++fallbackIds}`,
  now: () => number = Date.now,
  timers: { setTimeout: (run: () => void, ms: number) => unknown; clearTimeout: (handle: unknown) => void } = {
    setTimeout: (run, ms) => setTimeout(run, ms),
    clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  },
) {
  let state: OrchestratorState = seed ? { ...EMPTY_ORCHESTRATOR, snapshot: confirmedTasks(seed), loading: false, confirmed: false } : EMPTY_ORCHESTRATOR;
  let confirmed: OrchestratorSnapshot | null = seed;
  let patches: { patch: SettingsPatch }[] = [];
  let sent: Sent[] = [];
  let reads = 0;
  const gone = new Set<string>();
  let shown = state;
  const listeners = new Set<() => void>();
  let refs = 0;
  let live: { close(): void } | null = null;
  let unwatch: (() => void) | null = null;
  let reading: Promise<void> | null = null;
  let again = false;
  let writes = 0;
  let unconfirmed = !!seed;
  let confirmedAt = 0;
  const away = awayClock(now);
  let foreground = true;
  let retry: unknown = null;
  let retries = 0;
  let liveUp = false;

  const emit = (next: Partial<OrchestratorState> = {}) => {
    state = { ...state, ...next };
    const patched = confirmed
      ? withPatches(
          confirmed,
          patches.map((entry) => entry.patch),
          sent,
          gone,
        )
      : null;
    const showing = patched ? { ...state, snapshot: unconfirmed ? confirmedTasks(patched) : patched, confirmed: !unconfirmed } : state;
    if (sameState(shown, showing)) return;
    shown = showing;
    for (const listener of listeners) listener();
  };

  function openLive() {
    if (live || refs === 0 || !confirmed?.settings.enabled) return;
    let down = false;
    live = client.live("", {
      onSignal: (signal: LiveSignal) => {
        if (signal === "orchestrator") void refresh();
      },
      onStatus: (up) => {
        liveUp = up;
        if (up && down) void refresh();
        down = !up;
      },
    });
  }
  function closeLive() {
    live?.close();
    live = null;
    liveUp = false;
  }

  async function read() {
    const write = writes;
    const ticket = ++reads;
    try {
      const value = await client.call<OrchestratorSnapshot | null>("orchestrator:read", []);
      if (write !== writes) {
        again = true;
        return;
      }
      if (!value || typeof value !== "object" || !value.settings) {
        confirmed = null;
        emit({ snapshot: null, savedSettings: null, unavailable: true, loading: false, error: "" });
        return;
      }
      confirmed = keepEqualSnapshot(confirmed, confirmedSnapshot(value));
      unconfirmed = false;
      confirmedAt = now();
      retries = 0;
      sent = sent.filter((entry) => entry.after >= ticket);
      emit({ savedSettings: confirmed.settings, unavailable: false, noConversation: !Array.isArray(value.messages), loading: false, error: "" });
      if (value.settings.enabled) openLive();
      else closeLive();
    } catch (failure) {
      if (refused(failure)) {
        confirmed = null;
        emit({ snapshot: null, savedSettings: null, unavailable: true, loading: false, error: "" });
        return;
      }
      emit({ loading: false, error: message(failure, "Could not read Angelo.") });
      retryLater();
    }
  }

  function retryLater() {
    timers.clearTimeout(retry);
    retry = null;
    if (refs === 0 || !foreground) return;
    retry = timers.setTimeout(
      () => {
        retry = null;
        void refresh();
      },
      Math.min(RETRY_MS * 2 ** retries, RETRY_MAX_MS),
    );
    retries++;
  }
  function stopRetry() {
    timers.clearTimeout(retry);
    retry = null;
    retries = 0;
  }
  function doubt() {
    if (unconfirmed || !confirmed) return;
    unconfirmed = true;
    emit();
  }

  function refresh(): Promise<void> {
    if (reading) {
      again = true;
      return reading;
    }
    reading = (async () => {
      try {
        do {
          again = false;
          await read();
        } while (again);
      } finally {
        reading = null;
      }
    })();
    return reading;
  }

  async function run<T>(method: string, args: unknown[]): Promise<T> {
    writes++;
    try {
      return await client.call<T>(method, args);
    } finally {
      void refresh();
    }
  }

  return {
    get: () => shown,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    acquire() {
      refs++;
      if (refs === 1) {
        if (now() - confirmedAt >= UNCONFIRMED_AFTER) doubt();
        unwatch = appState.subscribe((active) => {
          foreground = active;
          if (away.change(active)) doubt();
          if (!active) return stopRetry();
          void refresh();
        });
        openLive();
      }
      return () => {
        refs--;
        if (refs > 0) return;
        if (liveUp && !unconfirmed) confirmedAt = now();
        closeLive();
        stopRetry();
        unwatch?.();
        unwatch = null;
      };
    },
    refresh,
    async saveSettings(patch: SettingsPatch) {
      const entry = { patch };
      patches = [...patches, entry];
      emit({ error: "", todaySaveError: "" });
      try {
        const saved = await run<OrchestratorSettings>("orchestrator:settings:save", [patch]);
        if (patch.todayOpenOnGithub !== undefined && saved?.todayOpenOnGithub !== patch.todayOpenOnGithub) {
          throw new Error("Update Milagre on Angelo’s computer to change how Today opens GitHub links.");
        }
        if (confirmed && saved) confirmed = { ...confirmed, settings: saved };
        patches = patches.filter((item) => item !== entry);
        emit({ savedSettings: state.savedSettings && saved ? saved : state.savedSettings });
        if (confirmed?.settings.enabled) openLive();
      } catch (failure) {
        patches = patches.filter((item) => item !== entry);
        const error = message(failure, "Could not change this setting.");
        emit(patch.todayOpenOnGithub === undefined ? { error } : { todaySaveError: error });
        throw failure;
      }
    },
    async send(prompt: string, { replyTo, ...options }: SendOptions = {}) {
      const quoted = replyTo ? { id: replyTo.id, text: replyTo.text.slice(0, 200) } : null;
      const entry: Sent = {
        task: null,
        message: outgoing(`sending-${newId()}`, prompt, options.images?.length ?? 0, quoted, options.call ?? null, options.videos),
        after: Infinity,
      };
      sent = [...sent, entry];
      emit();
      writes++;
      try {
        const sending = { ...options, sentAs: entry.message.id, ...(quoted ? { replyTo: quoted.id } : {}) };
        const task = await client.call<OrchestratorSendResult>("orchestrator:send", [prompt, sending]);
        sent = sent.map((item) => (item === entry ? { ...item, task: task && "id" in task ? task : null, after: reads } : item));
        emit();
        return task;
      } catch (failure) {
        sent = sent.filter((item) => item !== entry);
        emit();
        throw failure;
      } finally {
        void refresh();
      }
    },
    async act(method: string, args: unknown[], { optimisticDrop }: { optimisticDrop?: string } = {}) {
      if (optimisticDrop) {
        gone.add(optimisticDrop);
        emit();
      }
      try {
        return await run<unknown>(method, args);
      } finally {
        if (optimisticDrop) {
          gone.delete(optimisticDrop);
          emit();
        }
      }
    },
    async saveNotes(notes: OrchestratorMemoryNote[]) {
      if (confirmed) {
        confirmed = { ...confirmed, memory: { ...confirmed.memory, notes } };
        emit();
      }
      await run("orchestrator:memory:save", [notes]);
    },
  };
}

export type OrchestratorStore = ReturnType<typeof createOrchestratorStore>;
