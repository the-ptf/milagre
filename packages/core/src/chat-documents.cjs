const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { z } = require("zod");
const { validLinkId, isLinkScopeKey } = require("@milagre/shared/chat-scopes");
const { projectOfKey } = require("@milagre/shared/agent-runs");
const { MAX_DOCUMENTS, MAX_NOTE, notionDocumentUrl, mergeDocuments, documentsDigest, documentsBlock } = require("@milagre/shared/chat-documents");

const REFRESH_AFTER_MS = 60 * 60 * 1000;
const LINK_PREFIX = "milagre-link:";
const isNotion = (connector) => {
  try {
    return new URL(connector.url).hostname === "mcp.notion.com";
  } catch {
    return false;
  }
};

function titleOf(result) {
  if (!result || result.isError) return null;
  const text = (result.content ?? []).map((part) => (part?.type === "text" ? part.text : "")).join("\n");
  try {
    const title = JSON.parse(text)?.title;
    if (typeof title === "string" && title.trim()) return title.trim().slice(0, 200);
  } catch {}
  const found = /"title"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(text) ?? /<(?:page|database)\b[^>]*\btitle="([^"]*)"/.exec(text);
  return found?.[1]?.trim().slice(0, 200) || null;
}

function createChatDocuments({ file, connectors, validateChat, onChange = () => {}, now = Date.now }) {
  let saved,
    queue = Promise.resolve();
  const delivered = new Map();
  const serial = (fn) => {
    const result = queue.then(fn);
    queue = result.catch(() => {});
    return result;
  };

  async function load() {
    if (saved) return saved;
    try {
      saved = new Map(Object.entries(JSON.parse(await fs.readFile(file, "utf8"))));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      saved = new Map();
    }
    return saved;
  }
  async function persist(next) {
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(temporary, JSON.stringify(Object.fromEntries(next)), { mode: 0o600 });
      await fs.rename(temporary, file);
    } finally {
      await fs.rm(temporary, { force: true });
    }
    saved = next;
  }
  async function keyOf(request) {
    if (request?.linkId !== undefined) {
      if (!validLinkId(request.linkId)) throw Error("A Named Link id is required.");
      return `${LINK_PREFIX}${request.linkId}`;
    }
    if (typeof request?.chatId !== "string" || !request.chatId || request.chatId.length > 8192) throw Error("An existing Chat is required.");
    await validateChat(request.chatId);
    return request.chatId;
  }
  const notionConnectors = () => connectors.list().filter(isNotion);
  function connectorFor(connectorId) {
    const found = notionConnectors();
    if (connectorId) {
      const match = found.find((connector) => connector.id === connectorId);
      if (!match) throw Error(`There's no Notion connector named ${JSON.stringify(connectorId)}.`);
      return match;
    }
    if (!found.length) throw Error("Connect Notion first in Settings › Connectors.");
    if (found.length > 1) throw Error(`More than one Notion connector is connected (${found.map((c) => c.id).join(", ")}). Say which with connectorId.`);
    return found[0];
  }
  async function resolveTitle(connectorId, url) {
    try {
      return titleOf(await connectors.call(connectorId, "notion-fetch", { id: url }));
    } catch {
      return null;
    }
  }
  const read = async (key) => (await load()).get(key) ?? [];
  async function write(key, documents) {
    const next = new Map(await load());
    if (documents.length) next.set(key, documents);
    else next.delete(key);
    if (next.size > 20000) throw Error("Too many Chats have Documents. Detach unused ones first.");
    await persist(next);
  }
  async function refreshed(key, documents, allows) {
    const stale = documents.filter((document) => allows(document.connectorId) && now() - (document.checkedAt ?? 0) > REFRESH_AFTER_MS);
    if (!stale.length) return documents;
    const titles = new Map(await Promise.all(stale.map(async (document) => [document.url, await resolveTitle(document.connectorId, document.url)])));
    const next = documents.map((document) =>
      titles.has(document.url)
        ? {
            ...document,
            title: titles.get(document.url) ?? document.title,
            access: titles.get(document.url) !== null,
            checkedAt: now(),
          }
        : document,
    );
    await write(key, next);
    return next;
  }
  async function listing(key, extra = {}, allows = () => true) {
    const visible = (documents) => documents.map((document) => (allows(document.connectorId) ? document : { ...document, title: "", access: false }));
    const documents = await refreshed(key, await read(key), allows);
    const inherited =
      isLinkScopeKey(projectOfKey(key)) && key !== projectOfKey(key) ? await refreshed(projectOfKey(key), await read(projectOfKey(key)), allows) : [];
    return {
      ...extra,
      documents: visible(documents),
      inherited: visible(inherited),
      connectors: notionConnectors().map(({ id, name, state }) => ({ id, name, state })),
      limit: MAX_DOCUMENTS,
    };
  }

  const api = {
    list: (request, { allows } = {}) => serial(async () => listing(await keyOf(request), { chatId: request.chatId, linkId: request.linkId }, allows)),
    attach: (request, { allows = () => true } = {}) =>
      serial(async () => {
        const key = await keyOf(request);
        const url = notionDocumentUrl(request.url);
        if (!url) throw Error("Only Notion pages and databases can be attached for now. Use a notion.so or notion.site URL.");
        const note = typeof request.note === "string" ? request.note.trim().slice(0, MAX_NOTE) : "";
        const documents = await read(key);
        const existing = documents.find((document) => document.url === url);
        if (!existing && documents.length >= MAX_DOCUMENTS)
          throw Error(`A ${request.linkId ? "Named Link" : "Chat"} holds at most ${MAX_DOCUMENTS} Documents. Detach one first.`);
        const connector = existing ? { id: existing.connectorId } : connectorFor(request.connectorId);
        if (!allows(connector.id)) throw Error("Notion is off for this Account. Turn it on in Settings › Connectors.");
        const title = await resolveTitle(connector.id, url);
        const document = {
          connectorId: connector.id,
          url,
          title: title ?? existing?.title ?? "",
          ...(note || (existing && request.note === undefined && existing.note) ? { note: request.note === undefined ? existing.note : note } : {}),
          access: title !== null,
          addedAt: existing?.addedAt ?? now(),
          checkedAt: now(),
        };
        await write(key, existing ? documents.map((item) => (item === existing ? document : item)) : [...documents, document]);
        onChange(key, { kind: existing ? "updated" : "attached", document });
        return listing(key, { chatId: request.chatId, linkId: request.linkId }, allows);
      }),
    detach: (request, { allows } = {}) =>
      serial(async () => {
        const key = await keyOf(request);
        const url = notionDocumentUrl(request.url) ?? request.url;
        const documents = await read(key);
        const document = documents.find((item) => item.url === url);
        if (!document) throw Error("That Document isn't attached.");
        await write(
          key,
          documents.filter((item) => item !== document),
        );
        onChange(key, { kind: "detached", document });
        return listing(key, { chatId: request.chatId, linkId: request.linkId }, allows);
      }),
    setNote: (request) => api.attach({ ...request, note: typeof request.note === "string" ? request.note : "" }),
    copy: (from, to) =>
      serial(async () => {
        const documents = await read(from);
        if (documents.length) await write(to, documents);
      }),
    forget: (key) => serial(async () => (await load()).has(key) && write(key, [])),
    async forTurn(chatId, { allows = () => true } = {}) {
      const scope = projectOfKey(chatId);
      const own = await read(chatId);
      const link = isLinkScopeKey(scope) ? await read(scope) : [];
      const documents = mergeDocuments(own, link).map(({ inherited: _inherited, ...document }) => ({
        ...document,
        access: document.access !== false && allows(document.connectorId),
      }));
      const digest = documentsDigest(documents);
      const before = delivered.get(chatId);
      if ((before ?? "") === (documents.length ? digest : "")) return { text: "", commit() {} };
      const text = documentsBlock(documents, { removed: before !== undefined });
      return { text, commit: () => delivered.set(chatId, documents.length ? digest : "") };
    },
    reset: (chatId) => delivered.delete(chatId),
  };
  return api;
}

function chatDocumentToolDefinitions(chatId, api, allows = () => true) {
  return [
    {
      name: "chat_documents",
      description:
        "List the Documents attached to this Chat and, separately, the ones this Chat inherits from its Named Link. Each has the connector that opens it; read it with that connector's tools.",
      input: {},
      readOnly: true,
      run: async () => JSON.stringify(await api.list({ chatId }, { allows })),
    },
    {
      name: "chat_document_attach",
      description:
        "Attach a Notion page or database to this Chat by URL, so it is remembered across turns and the user sees it in the Chat's Documents. Optional note says when it matters. Attaching again updates the note. Only this Chat; a Named Link's Documents are the user's.",
      input: { url: z.string().min(1).max(2000), note: z.string().max(500).optional(), connectorId: z.string().max(16).optional() },
      readOnly: false,
      run: async (input) => JSON.stringify(await api.attach({ chatId, ...input }, { allows })),
    },
    {
      name: "chat_document_detach",
      description: "Remove a Document from this Chat by its URL. It stays in Notion.",
      input: { url: z.string().min(1).max(2000) },
      readOnly: false,
      run: async (input) => JSON.stringify(await api.detach({ chatId, ...input }, { allows })),
    },
  ];
}

module.exports = { createChatDocuments, chatDocumentToolDefinitions, titleOf };
