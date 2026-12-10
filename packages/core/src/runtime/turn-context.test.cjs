const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createRuntimeCommands } = require("../command-dispatcher.cjs");
const { registerTurnContext } = require("./turn-context.cjs");

const CHAT = "/repo#1";
async function fixture(t) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "turn-context-"));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const commands = createRuntimeCommands(),
    notes = [],
    events = [];
  const context = registerTurnContext({
    commands,
    dataDir,
    connectors: {
      list: () => [{ id: "notion", name: "Notion", url: "https://mcp.notion.com/mcp", state: "connected" }],
      call: async () => ({ content: [{ type: "text", text: '{"title":"Spec"}' }] }),
      allows: () => true,
    },
    existingChat: () => async () => {},
    chats: { addNote: async (key, note) => notes.push([key, note]) },
    scopeStates: () => ({ get: async () => ({ sessions: {}, worktrees: {} }) }),
    computerScope: () => ({ remote: null, thisMac: "mac" }),
    emit: (channel, payload) => events.push([channel, payload]),
  });
  return { commands, context, notes, events };
}

test("the commands attach and detach, leave a transcript line for a Chat and none for a Named Link, and announce every change", async (t) => {
  const { commands, notes, events } = await fixture(t);
  await commands.invoke("chat-documents:attach", [{ chatId: CHAT, url: "https://notion.so/Spec-1" }]);
  await commands.invoke("chat-documents:set-note", [{ chatId: CHAT, url: "https://notion.so/Spec-1", note: "payments" }]);
  const listing = await commands.invoke("chat-documents:list", [{ chatId: CHAT }]);
  assert.equal(listing.documents[0].note, "payments");
  await commands.invoke("chat-documents:detach", [{ chatId: CHAT, url: "https://notion.so/Spec-1" }]);
  await commands.invoke("chat-documents:attach", [{ linkId: "11111111-1111-1111-1111-111111111111", url: "https://notion.so/Shared-1" }]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    notes.map(([key, note]) => [key, note.context.change]),
    [
      [CHAT, "attached"],
      [CHAT, "updated"],
      [CHAT, "detached"],
    ],
  );
  assert.equal(notes[0][1].body, "Document attached: Spec");
  assert.deepEqual(
    events.map(([channel, { key, change }]) => [channel, key, change]),
    [
      ["chat-documents:changed", CHAT, "attached"],
      ["chat-documents:changed", CHAT, "updated"],
      ["chat-documents:changed", CHAT, "detached"],
      ["chat-documents:changed", "milagre-link:11111111-1111-1111-1111-111111111111", "attached"],
    ],
  );
});

test("a turn's context carries the Documents once, nothing while a turn is already running", async (t) => {
  const { commands, context } = await fixture(t);
  await commands.invoke("chat-documents:attach", [{ chatId: CHAT, url: "https://notion.so/Spec-1" }]);
  const request = { chatId: CHAT, prompt: "hi", provider: "claude" };
  const running = await context.build(request, { accountId: "a", active: true });
  assert.equal(running.text, "");
  const first = await context.build(request, { accountId: "a", active: false });
  assert.match(first.text, /<chat_documents>[\s\S]*Spec/);
  first.commit();
  assert.equal((await context.build(request, { accountId: "a", active: false })).text, "");
  context.documents.reset(CHAT);
  assert.match((await context.build(request, { accountId: "a", active: false })).text, /Spec/);
});
