import { test } from "node:test";
import assert from "node:assert/strict";
import { MASCOT_COLORS, ORCHESTRATOR_DEFAULTS, type OrchestratorSnapshot, type OrchestratorTask } from "@milagre/shared/orchestrator";
import type { LiveSignal } from "./live.ts";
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
  await sending;
  assert.deepEqual(
    mac.calls.find(([method]) => method === "orchestrator:send"),
    ["orchestrator:send", ["make it 90 seconds", { permissionMode: "auto", replyTo: "m7" }]],
  );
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
    ["orchestrator:send", ["review authentication", { analysis, permissionMode: "ask" }]],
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

for (const outcome of ["accepted", "rejected", "failed"] as const) {
  test(`an Angelo answer ${outcome} updates every task-list subscriber without waiting for another read`, async () => {
    const waiting = { id: "answer-task", state: "needs-answer", question: { text: "Which color?", options: [] } } as unknown as OrchestratorTask;
    const started = { ...waiting, state: "started", question: null, sessionId: 7 } as OrchestratorTask;
    const initial = snapshot({ enabled: true }, [waiting]);
    const response = Promise.withResolvers<unknown>();
    const stale = Promise.withResolvers<OrchestratorSnapshot>();
    let reads = 0;
    const store = createOrchestratorStore(
      {
        call: async <T>(method: string): Promise<T> => {
          if (method === "orchestrator:task:answer") return response.promise as Promise<T>;
          if (++reads === 1) return initial as T;
          if (reads === 2) return stale.promise as Promise<T>;
          return snapshot({ enabled: true }, [outcome === "accepted" ? started : waiting]) as T;
        },
        live: () => ({ close() {} }),
      },
      appState,
    );
    await store.refresh();
    const seen: string[] = [];
    store.subscribe(() => seen.push(store.get().snapshot!.tasks[0]!.state));
    const reading = store.refresh();
    const answering = store.act("orchestrator:task:answer", [waiting.id, "Blue"]);
    assert.equal(store.get().snapshot?.tasks[0]?.state, "needs-answer");
    if (outcome === "failed") {
      response.reject(new Error("Disconnected"));
      await assert.rejects(answering, /Disconnected/);
    } else {
      response.resolve(outcome === "accepted" ? started : false);
      await answering;
    }
    assert.equal(store.get().snapshot?.tasks[0]?.state, outcome === "accepted" ? "started" : "needs-answer");
    if (outcome === "accepted") assert.deepEqual(seen, ["started"]);
    stale.resolve(initial);
    await reading;
    assert.equal(store.get().snapshot?.tasks[0]?.state, outcome === "accepted" ? "started" : "needs-answer");
    if (outcome === "accepted") assert.ok(!seen.includes("needs-answer"), "an older read must not resurrect Answer");
  });
}
