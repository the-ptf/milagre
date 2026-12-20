import { test } from "node:test";
import assert from "node:assert/strict";
import { MASCOT_COLORS, ORCHESTRATOR_DEFAULTS, type OrchestratorSnapshot, type OrchestratorTask } from "@milagre/shared/orchestrator";
import type { LiveSignal } from "./live.ts";
import { dueStops } from "@milagre/shared/voice-turns";
import { createOrchestratorStore } from "./orchestrator-store.ts";

const snapshot = (patch: Partial<OrchestratorSnapshot["settings"]> = {}, tasks: OrchestratorTask[] = []): OrchestratorSnapshot => ({
  settings: { ...ORCHESTRATOR_DEFAULTS, ...patch },
  tasks,
  memory: { notes: [], trust: {}, sources: [], importedAt: null, importStartedAt: null, updatedAt: 0 },
  messages: [],
});

function host(initial: OrchestratorSnapshot, sending?: Promise<void>) {
  let current = initial;
  const calls: [string, unknown[]][] = [];
  const lives: { signal: (signal: LiveSignal) => void; closed: boolean }[] = [];
  const holds: (() => void)[] = [];
  const client = {
    async call<T>(method: string, args: unknown[]): Promise<T> {
      calls.push([method, args]);
      if (method === "orchestrator:read") return current as T;
      if (method === "orchestrator:settings:save") {
        await new Promise<void>((resolve) => holds.push(resolve));
        current = { ...current, settings: { ...current.settings, ...(args[0] as object) } };
        return current.settings as T;
      }
      if (method === "orchestrator:send") {
        const task = { id: "new", prompt: String(args[0]), title: "New", state: "routing", createdAt: 9 } as OrchestratorTask;
        current = { ...current, tasks: [...current.tasks, task] };
        if (sending) await sending;
        return task as T;
      }
      if (method === "agent:fail") throw new Error("Not available from mobile");
      return null as T;
    },
    live(_path: string, options: { onSignal: (signal: LiveSignal) => void }) {
      const entry = { signal: options.onSignal, closed: false };
      lives.push(entry);
      return {
        close() {
          entry.closed = true;
        },
      };
    },
  };
  return {
    client,
    calls,
    lives,
    release: () => holds.shift()?.(),
    set: (next: OrchestratorSnapshot) => {
      current = next;
    },
  };
}
const appState = { subscribe: () => () => {} };
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("it listens for the host's signal only while the Orchestrator is on", async () => {
  const mac = host(snapshot());
  const store = createOrchestratorStore(mac.client, appState);
  const release = store.acquire();
  await store.refresh();
  assert.equal(store.get().snapshot?.settings.enabled, false);
  assert.equal(mac.lives.length, 0);
  mac.set(snapshot({ enabled: true }));
  await store.refresh();
  assert.equal(mac.lives.length, 1);
  mac.set(snapshot({ enabled: true }, [{ id: "a", title: "A", createdAt: 1 } as OrchestratorTask]));
  mac.lives[0]?.signal("orchestrator");
  await settle();
  assert.deepEqual(
    store.get().snapshot?.tasks.map((task) => task.id),
    ["a"],
  );
  release();
  assert.equal(mac.lives[0]?.closed, true);
});

test("a setting shows at once and a sent task lands before the host lists it", async () => {
  const mac = host(snapshot({ enabled: true }));
  const store = createOrchestratorStore(mac.client, appState);
  await store.refresh();
  const saving = store.saveSettings({ mascotColor: MASCOT_COLORS[1] });
  assert.equal(store.get().snapshot?.settings.mascotColor, MASCOT_COLORS[1]);
  mac.release();
  await saving;
  assert.equal(store.get().snapshot?.settings.mascotColor, MASCOT_COLORS[1]);
  await store.send("fix it");
  assert.deepEqual(
    store.get().snapshot?.tasks.map((task) => task.id),
    ["new"],
  );
});

test("Angelo navigation follows saved settings through a failed enable and a successful retry", async () => {
  const mac = host(snapshot({ enabled: false }));
  let reject = true;
  const store = createOrchestratorStore(
    {
      ...mac.client,
      call: <T>(method: string, args: unknown[]) =>
        reject && method === "orchestrator:settings:save" ? Promise.reject(new Error("Enable failed")) : mac.client.call<T>(method, args),
    },
    appState,
  );
  await store.refresh();
  const failed = store.saveSettings({ enabled: true });
  assert.equal(store.get().snapshot?.settings.enabled, true);
  assert.equal(store.get().savedSettings?.enabled, false);
  await assert.rejects(failed, /Enable failed/);
  assert.equal(store.get().savedSettings?.enabled, false);
  reject = false;
  const retry = store.saveSettings({ enabled: true });
  assert.equal(store.get().savedSettings?.enabled, false);
  mac.release();
  await retry;
  assert.equal(store.get().savedSettings?.enabled, true);
});

test("an older computer without the Orchestrator reads as unavailable", async () => {
  const store = createOrchestratorStore(
    {
      call: () => Promise.reject(new Error("orchestrator:read is not available from mobile")),
      live: () => ({ close() {} }),
    },
    appState,
  );
  await store.refresh();
  assert.equal(store.get().unavailable, true);
  assert.equal(store.get().snapshot, null);
});

test("a sent message shows at once and a reply that needs no task leaves no task behind", async () => {
  let reply = () => {};
  const mac = host(
    snapshot({ enabled: true }),
    new Promise<void>((resolve) => {
      reply = resolve;
    }),
  );
  const store = createOrchestratorStore(mac.client, appState);
  await store.refresh();
  const sending = store.send("what's running?");
  assert.deepEqual(
    store.get().snapshot?.messages.map((message) => [message.role, message.text, message.pending]),
    [["user", "what's running?", true]],
  );
  reply();
  await sending;
  const bot = { id: "m2", role: "bot", kind: "text", text: "Two tasks.", at: 2, taskId: null, images: 0, pending: false, brief: null, replyTo: null } as const;
  mac.set({ ...snapshot({ enabled: true }), messages: [{ ...bot, id: "m1", role: "user", text: "what's running?", at: 1 }, bot] });
  await store.refresh();
  assert.deepEqual(store.get().snapshot?.tasks, []);
  assert.deepEqual(
    store.get().snapshot?.messages.map((message) => message.text),
    ["what's running?", "Two tasks."],
  );
});

test("a computer from before the conversation says so instead of waiting on replies it will never send", async () => {
  const { messages: _messages, ...old } = snapshot({ enabled: true });
  const store = createOrchestratorStore(host(old as OrchestratorSnapshot).client, appState);
  await store.refresh();
  assert.deepEqual(store.get().snapshot?.messages, []);
  assert.equal(store.get().noConversation, true);
  const current = createOrchestratorStore(host(snapshot({ enabled: true })).client, appState);
  await current.refresh();
  assert.equal(current.get().noConversation, false);
});

test("a reply sends the quoted message's id and shows the quote on the sent message at once", async () => {
  const mac = host(snapshot({ enabled: true }));
  const store = createOrchestratorStore(mac.client, appState);
  await store.refresh();
  const quoted = { id: "m7", text: "Started Fix the rest timer in gym" };
  const sending = store.send("make it 90 seconds", { permissionMode: "auto", replyTo: quoted });
  assert.deepEqual(store.get().snapshot?.messages.at(-1)?.replyTo, quoted);
  const shown = store.get().snapshot?.messages.at(-1)?.id;
  await sending;
  assert.deepEqual(
    mac.calls.find(([method]) => method === "orchestrator:send"),
    ["orchestrator:send", ["make it 90 seconds", { permissionMode: "auto", sentAs: shown, replyTo: "m7" }]],
  );
  assert.match(shown ?? "", /^sending-/);
});

test("a direct run returns its Chat without inventing an optimistic task", async () => {
  const direct = { kind: "direct", projectPath: "/app", sessionId: 7, provider: "codex", model: "chosen", fastMode: false, ultracode: false };
  const mac = host(snapshot({ enabled: true }));
  const store = createOrchestratorStore(
    {
      ...mac.client,
      call: async <T>(method: string, args: unknown[]): Promise<T> => (method === "orchestrator:send" ? (direct as T) : mac.client.call<T>(method, args)),
    },
    appState,
  );
  await store.refresh();
  assert.deepEqual(await store.send("run on Codex: Review"), direct);
  assert.deepEqual(store.get().snapshot?.tasks, []);
  await store.refresh();
  assert.equal(
    store.get().snapshot?.messages.some((message) => message.pending),
    false,
  );
});

test("analysis selection reaches the computer with a phone's request and permission mode", async () => {
  const mac = host(snapshot({ enabled: true }));
  const store = createOrchestratorStore(mac.client, appState);
  await store.refresh();
  const analysis = { provider: "codex" as const, model: "gpt-6.2-astra" };
  await store.send("review authentication", { analysis, permissionMode: "ask" });
  assert.deepEqual(
    mac.calls.find(([method]) => method === "orchestrator:send"),
    ["orchestrator:send", ["review authentication", { analysis, permissionMode: "ask", sentAs: sentAsOf(mac.calls) }]],
  );
});

test("a read that changed nothing leaves the shown thread as it was, and a changed one keeps its untouched messages", async () => {
  const message = (id: string, text: string) =>
    ({ id, role: "bot", kind: "text", text, at: 1, taskId: null, images: 0, pending: false, brief: null, replyTo: null }) as const;
  const mac = host({ ...snapshot({ enabled: true }), messages: [message("a", "Hi"), message("b", "There")] });
  const store = createOrchestratorStore(mac.client, appState);
  let notified = 0;
  store.subscribe(() => notified++);
  await store.refresh();
  const first = store.get();
  mac.set({ ...snapshot({ enabled: true }), messages: [message("a", "Hi"), message("b", "There")] });
  await store.refresh();
  assert.equal(store.get(), first);
  assert.equal(notified, 1);
  mac.set({ ...snapshot({ enabled: true }), messages: [message("a", "Hi"), message("b", "There, again")] });
  await store.refresh();
  const messages = store.get().snapshot?.messages ?? [];
  assert.equal(messages[0], first.snapshot?.messages[0]);
  assert.notEqual(messages[1], first.snapshot?.messages[1]);
  assert.equal(store.get().snapshot?.settings, first.snapshot?.settings);
  assert.equal(notified, 2);
});

function sentAsOf(calls: unknown[][]) {
  const send = calls.find(([method]) => method === "orchestrator:send") as [string, [string, { sentAs?: string }]] | undefined;
  return send?.[1][1].sentAs;
}

test("every send's temporary id comes from the id source, so a later launch never reuses an earlier one", async () => {
  const mac = host(snapshot({ enabled: true }));
  const ids = ["4f1c", "9a2e"];
  const store = createOrchestratorStore(mac.client, appState, null, () => ids.shift() ?? "spent");
  await store.refresh();
  await store.send("how is the PR?", { call: "call-1" });
  await store.send("how is the PR?", { call: "call-1" });
  const sent = mac.calls.filter(([method]) => method === "orchestrator:send").map(([, args]) => (args as [string, { sentAs?: string }])[1].sentAs);
  assert.deepEqual(sent, ["sending-4f1c", "sending-9a2e"]);
});

test("after a restart, a stop the caller left on a new send goes to that send's saved message, not an older one", async () => {
  const before = host(snapshot({ enabled: true }));
  const first = createOrchestratorStore(before.client, appState, null, () => "4f1c");
  await first.refresh();
  await first.send("how is the PR?", { call: "call-1" });
  const older = { id: "m1", role: "user", text: "how is the PR?", call: "call-1", sentAs: sentAsOf(before.calls) };

  const after = host(snapshot({ enabled: true }));
  const second = createOrchestratorStore(after.client, appState, null, () => "9a2e");
  await second.refresh();
  await second.send("how is the PR?", { call: "call-2" });
  const shown = sentAsOf(after.calls) ?? "";
  assert.notEqual(shown, older.sentAs, "the new launch's temporary id isn't the earlier launch's");
  const refs = { unstopped: { current: [shown] } };
  assert.deepEqual(dueStops([older], refs), [], "the earlier launch's saved message never takes the stop");
  assert.deepEqual(refs.unstopped.current, [shown]);
  const saved = { id: "m2", role: "user", text: "how is the PR?", call: "call-2", sentAs: shown };
  assert.deepEqual(dueStops([older, saved], refs), ["m2"]);
});

test("after a seed or hours away, Angelo shows no question until a read confirms it, and a failed read tries again", async () => {
  const asking = { id: "q", title: "Q", state: "needs-answer", createdAt: 1, question: { text: "Red or Blue?" } } as OrchestratorTask;
  const mac = host(snapshot({ enabled: true }, [asking]));
  let failing = false;
  const client = {
    ...mac.client,
    call: <T>(method: string, args: unknown[]) =>
      failing && method === "orchestrator:read" ? Promise.reject(new Error("Connection lost")) : mac.client.call<T>(method, args),
  };
  let clock = 1_000_000;
  let foreground: (active: boolean) => void = () => {};
  const app = {
    subscribe: (listener: (active: boolean) => void) => {
      foreground = listener;
      return () => {};
    },
  };
  const waiting: (() => void)[] = [];
  const timers = {
    setTimeout: (run: () => void) => (waiting.push(run), run),
    clearTimeout: (handle: unknown) => {
      const at = waiting.indexOf(handle as () => void);
      if (at >= 0) waiting.splice(at, 1);
    },
  };
  const asked = () =>
    store
      .get()
      .snapshot?.tasks.filter((task) => task.state === "needs-answer")
      .map((task) => task.id);
  const store = createOrchestratorStore(client, app, snapshot({ enabled: true }, [asking]), undefined, () => clock, timers);
  assert.deepEqual(asked(), [], "a snapshot another connection read is not shown as asking");
  assert.equal(store.get().confirmed, false, "nor are the questions its Chats show");
  assert.equal(store.get().savedSettings, null, "a replacement client has not yet read its own settings");
  const release = store.acquire();
  await store.refresh();
  assert.deepEqual(asked(), ["q"]);
  assert.equal(store.get().confirmed, true);

  foreground(false);
  clock += 5_000;
  foreground(true);
  assert.deepEqual(asked(), ["q"], "a quick trip away keeps the question while it is read again");
  await settle();

  foreground(false);
  clock += 3 * 60 * 60 * 1000;
  failing = true;
  mac.set(snapshot({ enabled: true }, [{ ...asking, state: "started" }]));
  foreground(true);
  assert.deepEqual(asked(), [], "after hours away the old question is hidden at once");
  assert.equal(store.get().confirmed, false);
  await settle();
  assert.deepEqual(asked(), []);
  assert.match(store.get().error, /Connection lost/);
  assert.equal(store.get().savedSettings?.enabled, true, "the offline conversation was read on this connection");
  assert.equal(waiting.length, 1, "the failed read is tried again");

  failing = false;
  waiting.shift()!();
  await settle();
  assert.deepEqual(asked(), []);
  assert.equal(store.get().snapshot?.tasks[0]?.state, "started");
  assert.equal(store.get().confirmed, true);
  assert.equal(store.get().error, "");
  release();
});

test("a host that ignores the Today opener setting cannot confirm a successful change", async () => {
  const initial = snapshot({ enabled: true });
  const mac = host(initial);
  const store = createOrchestratorStore(
    {
      ...mac.client,
      call: <T>(method: string, args: unknown[]) =>
        method === "orchestrator:settings:save" ? Promise.resolve(initial.settings as T) : mac.client.call<T>(method, args),
    },
    appState,
  );
  await store.refresh();
  await assert.rejects(store.saveSettings({ todayOpenOnGithub: true }), /Update Milagre/);
  await store.refresh();
  assert.equal(store.get().snapshot?.settings.todayOpenOnGithub, false);
  assert.match(store.get().todaySaveError, /Update Milagre/);
  await store.saveSettings({ todayOpenOnGithub: false });
  assert.equal(store.get().todaySaveError, "");
});
