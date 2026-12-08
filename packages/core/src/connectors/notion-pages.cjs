const { PROVIDERS } = require("@milagre/shared/providers");

function notionPages(result) {
  if (result?.isError) throw new Error("Notion could not complete this search.");
  const bodies = [result?.structuredContent];
  for (const block of result?.content ?? []) {
    if (block.type !== "text") continue;
    try {
      bodies.push(JSON.parse(block.text));
    } catch {}
  }
  const pages = new Map();
  for (const body of bodies) {
    for (const row of Array.isArray(body?.results) ? body.results : []) {
      if (row?.type !== "page" && row?.object !== "page") continue;
      if (typeof row.id !== "string" || !/^(?:[a-f\d]{32}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i.test(row.id)) continue;
      const id = row.id.replaceAll("-", "").toLowerCase();
      if (typeof row.title === "string" && row.title.trim()) pages.set(id, { title: row.title.trim(), url: "https://www.notion.so/" + id });
    }
  }
  return [...pages.values()];
}

function registerNotionPages({ commands, validateAccountScope, accounts, scopeStates, agents, integrations }) {
  const { connectors } = integrations;
  commands.handle("notion:pages", async (_event, key, chatId, draftProvider, query) => {
    if (typeof query !== "string" || !query.trim() || query.length > 256) throw new Error("Enter a page title of up to 256 characters.");
    const scope = await validateAccountScope(key);
    const session = chatId == null ? null : (await scopeStates.get(scope)).sessions[chatId];
    if (chatId != null && (!Number.isSafeInteger(chatId) || chatId < 1 || !session)) throw new Error("Reopen this Chat to search Notion.");
    const provider = session?.provider ?? draftProvider;
    if (!PROVIDERS.includes(provider)) throw new Error("Choose a provider first.");
    const account = () =>
      (session && agents.activeAccount(`${scope}#${chatId}`, provider)?.accountId) ??
      session?.orchestrator?.accounts?.[provider] ??
      accounts.selected(provider, scope);
    const accountId = account();
    const allowed = () => (accountId && account() === accountId ? connectors.forUrl("https://mcp.notion.com/mcp", provider, accountId) : []);
    const sources = allowed();
    if (!sources.length) throw new Error("No connected Notion workspace is available to this Chat's account.");
    const pages = new Map();
    for (const id of sources) {
      if (!allowed().includes(id)) continue;
      if (!connectors.ready(provider, accountId, id).length) await connectors.check(id);
      if (!allowed().includes(id)) continue;
      const supported = connectors.ready(provider, accountId, id).some(({ tools }) => tools.some((tool) => tool.name === "notion-search"));
      if (!supported) continue;
      const result = await connectors.call(id, "notion-search", { query: query.trim(), query_type: "internal" }).catch(() => {
        throw new Error("Notion could not complete this search. Check the connector in Settings.");
      });
      pages.set(id, notionPages(result));
    }
    const unique = new Map();
    if (!allowed().some((id) => pages.has(id))) throw new Error("No connected Notion workspace is available to this Chat's account.");
    for (const id of allowed()) {
      for (const page of pages.get(id) ?? []) unique.set(page.url, page);
    }
    return [...unique.values()];
  });
}

module.exports = { registerNotionPages };
