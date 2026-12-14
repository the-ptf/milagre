import type {
  BoardColumn,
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

export type OrchestratorState = {
  snapshot: OrchestratorSnapshot | null;
  error: string;
  unavailable: boolean;
  /** The computer's Milagre predates the conversation: its snapshot has no messages, so sends would never get a reply. */
  noConversation: boolean;
  loading: boolean;
};
export type OrchestratorClient = {
  call: <T>(method: string, args: unknown[]) => Promise<T>;
  live: (path: string, options: Pick<LiveOptions, "onSignal" | "onStatus">) => { close(): void };
};
export type AppStateLike = { subscribe: (listener: (active: boolean) => void) => () => void };
export type SettingsPatch = Partial<OrchestratorSettings>;

const EMPTY: OrchestratorState = { snapshot: null, error: "", unavailable: false, noConversation: false, loading: true };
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

const sameState = (a: OrchestratorState, b: OrchestratorState) =>
  a.snapshot === b.snapshot && a.error === b.error && a.unavailable === b.unavailable && a.noConversation === b.noConversation && a.loading === b.loading;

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

/** `seed` is what another connection to the same computer last read, shown until this one reads its own. */
export function createOrchestratorStore(
  client: OrchestratorClient,
  appState: AppStateLike,
  seed: OrchestratorSnapshot | null = null,
  newId: () => string = () => `local-${++fallbackIds}`,
) {
  let state: OrchestratorState = seed ? { ...EMPTY, snapshot: seed, loading: false } : EMPTY;
  let boardTab: BoardColumn | null = null;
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

  const emit = (next: Partial<OrchestratorState> = {}) => {
    state = { ...state, ...next };
    const showing = confirmed
      ? {
          ...state,
          snapshot: withPatches(
            confirmed,
            patches.map((entry) => entry.patch),
            sent,
            gone,
          ),
        }
      : state;
    if (sameState(shown, showing)) return;
    shown = showing;
    if (!shown.snapshot?.settings.enabled || shown.snapshot.settings.boardHidden) boardTab = null;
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
        if (up && down) void refresh();
        down = !up;
      },
    });
  }
  function closeLive() {
    live?.close();
    live = null;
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
        emit({ snapshot: null, unavailable: true, loading: false, error: "" });
        return;
      }
      confirmed = keepEqualSnapshot(confirmed, confirmedSnapshot(value));
      sent = sent.filter((entry) => entry.after >= ticket);
      emit({ unavailable: false, noConversation: !Array.isArray(value.messages), loading: false, error: "" });
      if (value.settings.enabled) openLive();
      else closeLive();
    } catch (failure) {
      if (refused(failure)) {
        confirmed = null;
        emit({ snapshot: null, unavailable: true, loading: false, error: "" });
        return;
      }
      emit({ loading: false, error: message(failure, "Could not read Angelo.") });
    }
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
    rememberView(tab: BoardColumn | null) {
      boardTab = tab;
    },
    lastBoard: () => (shown.snapshot?.settings.enabled && !shown.snapshot.settings.boardHidden ? boardTab : null),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    acquire() {
      refs++;
      if (refs === 1) {
        unwatch = appState.subscribe((active) => {
          if (active) void refresh();
        });
        openLive();
      }
      return () => {
        refs--;
        if (refs > 0) return;
        closeLive();
        unwatch?.();
        unwatch = null;
      };
    },
    refresh,
    async saveSettings(patch: SettingsPatch) {
      const entry = { patch };
      patches = [...patches, entry];
      emit({ error: "" });
      try {
        const saved = await run<OrchestratorSettings>("orchestrator:settings:save", [patch]);
        if (confirmed && saved) confirmed = { ...confirmed, settings: saved };
        patches = patches.filter((item) => item !== entry);
        emit();
        if (confirmed?.settings.enabled) openLive();
      } catch (failure) {
        patches = patches.filter((item) => item !== entry);
        emit({ error: message(failure, "Could not change this setting.") });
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
