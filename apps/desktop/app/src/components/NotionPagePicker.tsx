import { unqualifyKey } from "@milagre/shared/chat-scopes";
import { useNotionPages, type NotionPage } from "@milagre/shared/use-notion-pages";
import { bridgeForKey } from "../lib/computer-bridge";

export function NotionPagePicker({ scope, chat, provider, pick }: { scope: string; chat: number | null; provider: string; pick: (page: NotionPage) => void }) {
  const menu = useNotionPages((query) => bridgeForKey(scope).connectors.notionPages(unqualifyKey(scope), chat, provider, query));
  return (
    <div className="px-2 text-12 text-ink-2">
      <button type="button" onClick={menu.toggle} aria-expanded={menu.open}>
        Link Notion page
      </button>
      {menu.open && (
        <div className="my-1 grid gap-1">
          <div className="flex gap-2">
            <input
              autoFocus
              aria-label="Notion page title"
              placeholder="Page title"
              maxLength={256}
              value={menu.query}
              onChange={(event) => menu.change(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  event.stopPropagation();
                  void menu.submit();
                }
              }}
            />
            <button type="button" disabled={!menu.query.trim()} onClick={menu.submit}>
              Search
            </button>
          </div>
          {menu.status && <div role="status">{menu.status}</div>}
          <div className="grid max-h-40 gap-1 overflow-y-auto">
            {menu.pages.map((page) => (
              <button
                type="button"
                className="text-left hover:bg-hover"
                key={page.url}
                onClick={() => {
                  pick(page);
                  menu.toggle();
                }}
              >
                {page.title}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
