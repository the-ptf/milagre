import assert from "node:assert/strict";
import test from "node:test";
import type { ChatMessage } from "@milagre/shared/model";
import {
  mergeTail,
  peekChatPage,
  refreshChatPage,
  savedChange,
  setChatPageDisk,
  setChatPagesForeground,
  subscribeChatPage,
  trimChatPage,
  warmChatPages,
  type PageDisk,
} from "./chat-pages.ts";

const message = (id: number, body = `m${id}`) => ({ id, session_id: 1, body, role: "user", context: null }) as ChatMessage;
const page = (ids: number[], hasMore = false, total = ids.length) => ({ messages: ids.map((id) => message(id)), hasMore, total });
const ids = (value: { messages: ChatMessage[] } | null | undefined) => value?.messages.map((item) => item.id);
async function advance(timers: { tick(milliseconds?: number): void }, milliseconds: number) {
  timers.tick(milliseconds);
  await new Promise<void>((resolve) => setImmediate(resolve));
}

test("the Chat's last turns read again replace the window's, keeping what came before", () => {
  const current = page([1, 2, 3, 4], true, 10);
  assert.deepEqual(ids(mergeTail(current, page([3, 4, 5], true, 11))), [1, 2, 3, 4, 5]);
  const edited = mergeTail(current, { messages: [message(3, "edited"), message(4)], hasMore: true, total: 10 });
  assert.ok(edited?.messages[2]);
  assert.equal(edited.messages[2].body, "edited");
  assert.deepEqual(ids(mergeTail(current, page([3], true, 9))), [1, 2, 3], "a removed message goes");
});

test("an unchanged tail keeps the same window, and one that starts after the window asks for a reload", () => {
  const current = page([1, 2, 3, 4], true, 10);
  assert.equal(mergeTail(current, page([3, 4], true, 10)), current);
  assert.equal(mergeTail(current, page([7, 8], true, 14)), null);
  assert.deepEqual(ids(mergeTail(page([]), page([1, 2]))), [1, 2], "an empty window takes the tail");
});

test("a read of the streaming turns alone never reads the Chat's messages again; a new Project state reads its last turns once", async () => {
  const reads: (number | undefined)[] = [];
  const client = {
    url: "test://pages",
    chatMessages: async (_path: string, _chatId: number, options?: { turns?: number }) => {
      reads.push(options?.turns);
      return page([1, 2]);
    },
  };
  const first = { project: { path: "/p", state: { sessions: {} } }, runs: { runs: {}, seq: 1 } };
  // A runs read: the same Project state, new runs (session.tsx keeps them out of the snapshot, but a whole one has both).
  const runsOnly = { ...first, runs: { runs: { "/p#1": {} }, seq: 2 } };
  const saved = { project: { path: "/p", state: { sessions: {}, saved: true } }, runs: runsOnly.runs };
  // What useChatPage's effect does: read when what it depends on (savedChange of `changed`) is a new value.
  let last: unknown = Symbol("none");
  const render = async (changed: unknown) => {
    const key = savedChange(changed);
    if (key === last) return;
    last = key;
    await refreshChatPage("test://pages|/p#1", client, "/p", 1);
  };
  await render(first);
  assert.deepEqual(reads, [6], "the first showing reads the small window");
  await render(runsOnly);
  await render({ ...runsOnly, runs: { runs: {}, seq: 3 } });
  assert.deepEqual(reads, [6], "runs-only changes read nothing");
  await render(saved);
  assert.deepEqual(reads, [6, 2], "a new Project state reads the last turns once");
  assert.equal(savedChange(saved.project.state), saved.project.state, "a Project state passed as is counts as itself");
});

test("a failed first page retries twice with backoff before showing its error", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"], now: 0 });
  const key = "test://retry|/p#1";
  let reads = 0;
  const client = {
    url: "test://retry",
    chatMessages: async () => {
      reads++;
      throw new Error("Offline");
    },
  };
  const reading = refreshChatPage(key, client, "/p", 1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reads, 1);
  await advance(t.mock.timers, 499);
  assert.equal(reads, 1);
  await advance(t.mock.timers, 1);
  assert.equal(reads, 2);
  await advance(t.mock.timers, 1499);
  assert.equal(reads, 2);
  await advance(t.mock.timers, 1);
  await reading;
  assert.equal(reads, 3);
  assert.equal(peekChatPage(key)?.error, "Offline");
});

test("a failed tail refresh retries once and merges the recovered tail", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"], now: 0 });
  const key = "test://retry-tail|/p#1";
  const reads: (number | undefined)[] = [];
  let failTail = false;
  const client = {
    url: "test://retry-tail",
    chatMessages: async (_path: string, _chatId: number, options?: { turns?: number }) => {
      const turns = options?.turns;
      reads.push(turns);
      if (turns === 6) return page([1, 2]);
      if (failTail) {
        failTail = false;
        throw new Error("Offline");
      }
      return page([2, 3], false, 3);
    },
  };
  await refreshChatPage(key, client, "/p", 1);
  failTail = true;
  const reading = refreshChatPage(key, client, "/p", 1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(reads, [6, 2]);
  await advance(t.mock.timers, 499);
  assert.deepEqual(reads, [6, 2]);
  await advance(t.mock.timers, 1);
  await reading;
  assert.deepEqual(reads, [6, 2, 2]);
  assert.deepEqual(ids(peekChatPage(key)!), [1, 2, 3]);
  assert.equal(peekChatPage(key)?.error, undefined);
});

test("the Project-opening recovery is not retried as a failed page", async () => {
  const key = "test://retry-open|/p#1";
  let reads = 0;
  const client = {
    url: "test://retry-open",
    chatMessages: async () => {
      reads++;
      throw new Error("Open the Project before reading its messages.");
    },
  };
  await refreshChatPage(key, client, "/p", 1);
  assert.equal(reads, 1);
});

/** A disk that holds pages in memory, for these tests. */
function memoryDisk(kept: Record<string, ReturnType<typeof page>> = {}) {
  const writes: string[] = [];
  const disk: PageDisk = {
    read: async (key) => kept[key] ?? null,
    write: async (key, value) => {
      writes.push(key);
      kept[key] = value;
    },
  };
  return { disk, kept, writes };
}

test("six turns paint first, the full window lands next, and only the full window reaches disk", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"], now: 0 });
  const key = "test://backfill|/p#1";
  const { disk, kept } = memoryDisk();
  setChatPageDisk(disk);
  t.after(() => setChatPageDisk(null));
  const server = Array.from({ length: 30 }, (_, index) => index + 1);
  let release!: () => void;
  const hold = new Promise<void>((resolve) => (release = resolve));
  const reads: (number | undefined)[] = [];
  const client = {
    url: "test://backfill",
    chatMessages: async (_path: string, _chatId: number, options?: { turns?: number }) => {
      const turns = options?.turns;
      reads.push(turns);
      if (turns === 20) await hold;
      return page(server.slice(-(turns ?? 20)), true, server.length);
    },
  };
  const reading = refreshChatPage(key, client, "/p", 1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(ids(peekChatPage(key)!), server.slice(-6));
  assert.equal(peekChatPage(key)?.loading, true);
  await advance(t.mock.timers, 300);
  assert.equal(kept[key], undefined);
  release();
  await reading;
  assert.deepEqual(ids(peekChatPage(key)!), server.slice(-20));
  assert.equal(peekChatPage(key)?.loading, false);
  await advance(t.mock.timers, 300);
  assert.deepEqual(ids(kept[key]), server.slice(-20));
  assert.deepEqual(reads, [6, 20]);
});

test("a tail refresh queued behind the first-page backfill adds new messages once", async () => {
  const key = "test://backfill-tail|/p#1";
  const stop = subscribeChatPage(key, () => {});
  const server = Array.from({ length: 30 }, (_, index) => index + 1);
  let release!: () => void;
  const hold = new Promise<void>((resolve) => (release = resolve));
  const reads: (number | undefined)[] = [];
  const client = {
    url: "test://backfill-tail",
    chatMessages: async (_path: string, _chatId: number, options?: { turns?: number }) => {
      const turns = options?.turns;
      reads.push(turns);
      if (turns === 20) {
        await hold;
        return page(server.slice(10, 30), true, 30);
      }
      return page(server.slice(-(turns ?? 20)), server.length > (turns ?? 20), server.length);
    },
  };
  const first = refreshChatPage(key, client, "/p", 1);
  await new Promise((resolve) => setImmediate(resolve));
  server.push(31);
  const queued = refreshChatPage(key, client, "/p", 1);
  release();
  await Promise.all([first, queued]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(reads, [6, 20, 2]);
  assert.deepEqual(ids(peekChatPage(key)!), server.slice(10));
  assert.equal(new Set(peekChatPage(key)!.messages.map((message) => message.id)).size, 21);
  stop();
});

test("a Chat opened before paints from its copy on the phone while its computer answers", async () => {
  const { disk } = memoryDisk({ "test://copy|/p#1": page([1, 2]) });
  setChatPageDisk(disk);
  let answer!: (value: ReturnType<typeof page>) => void;
  const client = { url: "test://copy", chatMessages: () => new Promise<ReturnType<typeof page>>((resolve) => (answer = resolve)) };
  const reading = refreshChatPage("test://copy|/p#1", client, "/p", 1);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(ids(peekChatPage("test://copy|/p#1")!), [1, 2], "the copy shows at once");
  assert.equal(peekChatPage("test://copy|/p#1")?.loading, true);
  answer(page([1, 2, 3]));
  await reading;
  assert.deepEqual(ids(peekChatPage("test://copy|/p#1")!), [1, 2, 3], "the computer's answer replaces it");
  setChatPageDisk(null);
});

test("a computer's five most recent Chats are copied to the phone, skipping current copies and shown Chats", async () => {
  const { disk, writes } = memoryDisk({ "test://warm|/p#2": page([20]) });
  setChatPageDisk(disk);
  const reads: number[] = [];
  const client = {
    url: "test://warm",
    chatMessages: async (_path: string, chatId: number) => {
      reads.push(chatId);
      return page([chatId * 10]);
    },
  };
  // Chat 1 is on screen.
  await refreshChatPage("test://warm|/p#1", client, "/p", 1);
  reads.length = 0;
  const chats = [1, 2, 3, 4, 5, 6, 7].map((chatId) => ({ projectPath: "/p", chatId, lastAt: 100 - chatId, lastId: chatId * 10 }));
  let limited = 0;
  await warmChatPages(client, chats, (work) => (limited++, work()));
  // The five most recent: 1 (shown), 2 (its copy ends on its last message), then 3, 4, 5.
  assert.deepEqual(reads, [3, 4, 5]);
  assert.equal(limited, 3, "every read goes through the computer's request limit");
  assert.deepEqual(writes, ["test://warm|/p#3", "test://warm|/p#4", "test://warm|/p#5"]);
  assert.deepEqual(ids(peekChatPage("test://warm|/p#2")), [20], "the disk copy is ready for the first render");
  assert.deepEqual(ids(peekChatPage("test://warm|/p#3")), [30], "the fetched window is ready too");
  await warmChatPages(client, chats);
  assert.deepEqual(reads, [3, 4, 5], "each Chat is copied once");
  await warmChatPages({ ...client, chatMessages: async () => page([30, 31]) }, [{ projectPath: "/p", chatId: 3, lastAt: 101, lastId: 31 }]);
  assert.deepEqual(ids(peekChatPage("test://warm|/p#3")), [30, 31], "new activity replaces an inactive window before the next open");
  setChatPageDisk(null);
});

test("a Chat opened while warming is still reading keeps its newer transcript and disk copy", async (t) => {
  const key = "test://warm-open|/p#1";
  const { disk, kept } = memoryDisk();
  setChatPageDisk(disk);
  t.after(() => {
    setChatPageDisk(null);
    setChatPagesForeground(true);
  });
  let release!: (value: ReturnType<typeof page>) => void;
  const held = new Promise<ReturnType<typeof page>>((resolve) => (release = resolve));
  let requested!: () => void;
  const reading = new Promise<void>((resolve) => (requested = resolve));
  const server = [1, 2];
  let holding = true;
  const client = {
    url: "test://warm-open",
    chatMessages: async (_path: string, _chatId: number, options?: { turns?: number }) => {
      const turns = options?.turns ?? 20;
      if (holding) {
        holding = false;
        requested();
        return held;
      }
      return page(server.slice(-turns), server.length > turns, server.length);
    },
  };
  const warming = warmChatPages(client, [{ projectPath: "/p", chatId: 1, lastAt: 1, lastId: server.at(-1)! }]);
  await reading;
  const stop = subscribeChatPage(key, () => {});
  t.after(stop);
  await refreshChatPage(key, client, "/p", 1);
  server.push(3);
  await refreshChatPage(key, client, "/p", 1);
  setChatPagesForeground(false);
  setChatPagesForeground(true);
  assert.deepEqual(ids(kept[key]), server, "the newer transcript reaches disk");
  release(page([1, 2]));
  await warming;
  assert.deepEqual(ids(peekChatPage(key)!), server, "the newer transcript stays visible");
  assert.equal(peekChatPage(key)?.loading, false, "loading stays false");
  assert.deepEqual(ids(kept[key]), server, "the disk copy cannot regress to the older transcript");
});

test("a followed Chat's window stays bounded through successive refreshes, trimming after the read in flight", async () => {
  const key = "test://trim|/p#1";
  const server = Array.from({ length: 30 }, (_, index) => index + 1);
  let hold: Promise<void> | null = null;
  const client = {
    url: "test://trim",
    chatMessages: async (_path: string, _chatId: number, options?: { turns?: number }) => {
      if (hold) await hold;
      const turns = options?.turns ?? 20;
      return page(server.slice(-turns), server.length > turns, server.length);
    },
  };
  let notified = 0;
  const stop = subscribeChatPage(key, () => notified++);
  await refreshChatPage(key, client, "/p", 1);
  assert.equal(peekChatPage(key)?.messages.length, 20);
  // Each saved message reads the last turns again and grows the window a reader holds.
  for (let id = 31; id <= 55; id++) {
    server.push(id);
    await refreshChatPage(key, client, "/p", 1);
  }
  assert.equal(peekChatPage(key)?.messages.length, 45, "a read window keeps what it showed");
  // The screen asks to trim while the refresh bringing the next message is still on its way.
  let release!: () => void;
  hold = new Promise((resolve) => (release = resolve));
  server.push(56);
  const refresh = refreshChatPage(key, client, "/p", 1);
  trimChatPage(key, () => true);
  assert.equal(peekChatPage(key)?.messages.length, 45, "nothing is trimmed under a read in flight");
  const before = notified;
  release();
  hold = null;
  await refresh;
  const trimmed = peekChatPage(key)!;
  assert.deepEqual(
    ids(trimmed),
    Array.from({ length: 20 }, (_, index) => 37 + index),
    "the read settled, then the window kept its last turns",
  );
  assert.equal(trimmed.hasMore, true, "the dropped turns read again on scroll");
  assert.equal(trimmed.total, 56);
  assert.ok(notified > before, "the reader hears of the trim");
  // A reader who scrolled up while the read was on its way keeps everything.
  for (let id = 57; id <= 80; id++) {
    server.push(id);
    await refreshChatPage(key, client, "/p", 1);
  }
  hold = new Promise((resolve) => (release = resolve));
  server.push(81);
  const second = refreshChatPage(key, client, "/p", 1);
  trimChatPage(key, () => false);
  release();
  hold = null;
  await second;
  assert.equal(peekChatPage(key)?.messages.length, 45, "a reader scrolled up keeps the history");
  stop();
});

test("a Chat read cut off by the app leaving the foreground shows no error and reads again on return", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"], now: 0 });
  const key = "test://cut|/p#1";
  let reads = 0;
  let fail: (error: Error) => void = () => {};
  const client = {
    url: "test://cut",
    chatMessages: () => {
      reads++;
      if (reads === 1) return new Promise<ReturnType<typeof page>>((_resolve, reject) => (fail = reject));
      return Promise.resolve(page([1, 2]));
    },
  };
  const release = subscribeChatPage(key, () => {});
  const first = refreshChatPage(key, client, "/p", 1);
  setChatPagesForeground(false);
  fail(new Error("Connection lost"));
  await first;
  assert.equal(peekChatPage(key)?.error, undefined, "no error for a read the app's trip away cut off");
  await advance(t.mock.timers, 5000);
  assert.equal(reads, 1, "nothing is retried in the background");
  setChatPagesForeground(true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reads, 2);
  assert.deepEqual(ids(peekChatPage(key) ?? null), [1, 2]);
  assert.equal(peekChatPage(key)?.loading, false);
  release();
});

test("a background transition writes the Chat page with its pagination state", async () => {
  const key = "test://background-save|/p#1";
  const { disk, kept } = memoryDisk();
  setChatPageDisk(disk);
  const expected = page([1, 2], true, 4);
  await refreshChatPage(key, { url: "test://background-save", chatMessages: async () => expected }, "/p", 1);
  setChatPagesForeground(false);
  assert.deepEqual(kept[key], expected);
  setChatPagesForeground(true);
  setChatPageDisk(null);
});

test("warming still copies a later Chat when an earlier one fails", async () => {
  const { disk, writes } = memoryDisk();
  setChatPageDisk(disk);
  await warmChatPages(
    {
      url: "test://warm-failure",
      chatMessages: async (_path, id) => {
        if (id === 1) throw new Error("Offline");
        return page([id]);
      },
    },
    [
      { projectPath: "/p", chatId: 1, lastAt: 2, lastId: 1 },
      { projectPath: "/p", chatId: 2, lastAt: 1, lastId: 2 },
    ],
  );
  assert.deepEqual(writes, ["test://warm-failure|/p#2"]);
  setChatPageDisk(null);
});
