const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createChatDocuments, chatDocumentToolDefinitions, titleOf } = require("./chat-documents.cjs");

const LINK = "milagre-link:11111111-1111-1111-1111-111111111111";
const CHAT = "/repo#1";
const LINK_CHAT = `${LINK}#2`;
async function fixture(t, { notion = [{ id: "notion", url: "https://mcp.notion.com/mcp", name: "Notion", state: "connected" }], failTitle = false } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "chat-documents-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const calls = [],
    changes = [];
  let time = 1000;
  const docs = createChatDocuments({
    file: path.join(dir, "docs.json"),
    connectors: {
      list: () => [{ id: "slack", url: "https://mcp.slack.com/mcp", name: "Slack" }, ...notion],
      call: async (id, name, args) => {
        calls.push([id, name, args]);
        if (failTitle) throw Error("restricted");
        return { content: [{ type: "text", text: JSON.stringify({ title: `Title of ${args.id.split("/").pop()}` }) }] };
      },
    },
    validateChat: async (chatId) => {
      if (!chatId.includes("#")) throw Error("Open an existing Chat");
    },
    onChange: (key, change) => changes.push([key, change.kind]),
    now: () => time,
  });
  return { docs, calls, changes, tick: (ms) => (time += ms), dir };
}

test("attaching resolves the title through the Notion connector, dedupes by URL and keeps a note", async (t) => {
  const { docs, calls, changes } = await fixture(t);
  const first = await docs.attach({ chatId: CHAT, url: "https://www.notion.so/Spec-1?pvs=4", note: "read before payments" });
  assert.equal(first.documents.length, 1);
  assert.equal(first.documents[0].title, "Title of Spec-1");
  assert.equal(first.documents[0].note, "read before payments");
  assert.deepEqual(calls[0], ["notion", "notion-fetch", { id: "https://notion.so/Spec-1" }]);
  const kept = await docs.attach({ chatId: CHAT, url: "https://www.notion.so/Spec-1" });
  assert.equal(kept.documents.length, 1);
  assert.equal(kept.documents[0].note, "read before payments");
  assert.deepEqual(changes.map(([, kind]) => kind).slice(0, 2), ["attached", "updated"]);
});

test("a page the connector can't open is still attached, flagged without access, keeping its URL", async (t) => {
  const { docs } = await fixture(t, { failTitle: true });
  const { documents } = await docs.attach({ chatId: CHAT, url: "https://notion.so/Private-1" });
  assert.equal(documents[0].access, false);
  assert.equal(documents[0].title, "");
});

test("other services, a missing connector, several connectors and the limit are refused with a reason", async (t) => {
  const { docs } = await fixture(t);
  await assert.rejects(docs.attach({ chatId: CHAT, url: "https://docs.google.com/document/d/1" }), /Only Notion/);
  for (let i = 0; i < 20; i++) await docs.attach({ chatId: CHAT, url: `https://notion.so/p-${i}` });
  await assert.rejects(docs.attach({ chatId: CHAT, url: "https://notion.so/one-more" }), /at most 20/);
  const none = await fixture(t, { notion: [] });
  await assert.rejects(none.docs.attach({ chatId: CHAT, url: "https://notion.so/a" }), /Connect Notion/);
  const two = await fixture(t, {
    notion: [
      { id: "notion", url: "https://mcp.notion.com/mcp", name: "A" },
      { id: "notion_b", url: "https://mcp.notion.com/mcp", name: "B" },
    ],
  });
  await assert.rejects(two.docs.attach({ chatId: CHAT, url: "https://notion.so/a" }), /Say which/);
  assert.equal((await two.docs.attach({ chatId: CHAT, url: "https://notion.so/a", connectorId: "notion_b" })).documents[0].connectorId, "notion_b");
});

test("a Named Link's Documents reach its Chats on top of their own, and detaching removes them from all", async (t) => {
  const { docs } = await fixture(t);
  await docs.attach({ linkId: "11111111-1111-1111-1111-111111111111", url: "https://notion.so/Shared-1", note: "link note" });
  await docs.attach({ chatId: LINK_CHAT, url: "https://notion.so/Own-1" });
  const seen = await docs.list({ chatId: LINK_CHAT });
  assert.deepEqual(
    seen.documents.map((d) => d.title),
    ["Title of Own-1"],
  );
  assert.deepEqual(
    seen.inherited.map((d) => d.title),
    ["Title of Shared-1"],
  );
  const turn = await docs.forTurn(LINK_CHAT);
  assert.match(turn.text, /Own-1/);
  assert.match(turn.text, /Shared-1/);
  await docs.detach({ linkId: "11111111-1111-1111-1111-111111111111", url: "https://notion.so/Shared-1" });
  assert.doesNotMatch((await docs.forTurn(LINK_CHAT)).text, /Shared-1/);
});

test("the agent hears about the list once, again when it changes, and again after a reset", async (t) => {
  const { docs } = await fixture(t);
  assert.equal((await docs.forTurn(CHAT)).text, "");
  await docs.attach({ chatId: CHAT, url: "https://notion.so/Spec-1" });
  const first = await docs.forTurn(CHAT);
  assert.match(first.text, /<chat_documents>/);
  assert.match((await docs.forTurn(CHAT)).text, /Spec-1/, "not delivered until committed");
  first.commit();
  assert.equal((await docs.forTurn(CHAT)).text, "");
  docs.reset(CHAT);
  assert.match((await docs.forTurn(CHAT)).text, /Spec-1/);
  (await docs.forTurn(CHAT)).commit();
  await docs.detach({ chatId: CHAT, url: "https://notion.so/Spec-1" });
  const removal = await docs.forTurn(CHAT);
  assert.match(removal.text, /No Documents are attached/);
  removal.commit();
  assert.equal((await docs.forTurn(CHAT)).text, "");
});

test("a connector turned off for the Account is flagged in what the agent receives", async (t) => {
  const { docs } = await fixture(t);
  await docs.attach({ chatId: CHAT, url: "https://notion.so/Spec-1" });
  assert.match((await docs.forTurn(CHAT, { allows: () => false })).text, /no access/);
});

test("the agent's tools respect the Account's Notion access: no lookups, no titles, no attaching", async (t) => {
  const { docs, calls, tick } = await fixture(t);
  await docs.attach({ chatId: CHAT, url: "https://www.notion.so/Spec-1" });
  const before = calls.length;
  tick(2 * 60 * 60 * 1000);
  const tools = Object.fromEntries(chatDocumentToolDefinitions(CHAT, docs, () => false).map((tool) => [tool.name, tool]));
  const listed = JSON.parse(await tools.chat_documents.run({}));
  assert.equal(listed.documents[0].title, "");
  assert.equal(listed.documents[0].access, false);
  await assert.rejects(tools.chat_document_attach.run({ url: "https://www.notion.so/Other-2" }), /Notion is off for this Account/);
  assert.equal(calls.length, before);
});

test("titles refresh at most once an hour, a fork copies the list and forgetting a Chat drops it", async (t) => {
  const { docs, calls, tick } = await fixture(t);
  await docs.attach({ chatId: CHAT, url: "https://notion.so/Spec-1" });
  const after = calls.length;
  await docs.list({ chatId: CHAT });
  assert.equal(calls.length, after);
  tick(61 * 60 * 1000);
  await docs.list({ chatId: CHAT });
  assert.equal(calls.length, after + 1);
  await docs.copy(CHAT, "/repo#9");
  assert.equal((await docs.list({ chatId: "/repo#9" })).documents.length, 1);
  await docs.forget(CHAT);
  assert.equal((await docs.list({ chatId: CHAT })).documents.length, 0);
  await assert.rejects(docs.list({ chatId: "nope" }), /existing Chat/);
});

test("the agent can list, attach and detach only its own Chat's Documents", async (t) => {
  const { docs } = await fixture(t);
  const tools = Object.fromEntries(chatDocumentToolDefinitions(CHAT, docs).map((tool) => [tool.name, tool]));
  assert.deepEqual(Object.keys(tools), ["chat_documents", "chat_document_attach", "chat_document_detach"]);
  assert.equal(tools.chat_documents.readOnly, true);
  await tools.chat_document_attach.run({ url: "https://notion.so/Spec-1", note: "n" });
  assert.equal(JSON.parse(await tools.chat_documents.run({})).documents.length, 1);
  await tools.chat_document_detach.run({ url: "https://notion.so/Spec-1" });
  assert.equal(JSON.parse(await tools.chat_documents.run({})).documents.length, 0);
});

test("a title is read from Notion's JSON or tagged text and never from an error", () => {
  assert.equal(titleOf({ content: [{ type: "text", text: '{"title":"Spec","text":"x"}' }] }), "Spec");
  assert.equal(titleOf({ content: [{ type: "text", text: '<page url="u" title="Plan">…' }] }), "Plan");
  assert.equal(titleOf({ isError: true, content: [{ type: "text", text: '{"title":"x"}' }] }), null);
  assert.equal(titleOf({ content: [] }), null);
});
