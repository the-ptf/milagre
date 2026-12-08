import { useRef, useState } from "react";

export type NotionPage = { title: string; url: string };

export type NotionPageSearch = { notionPages: (scope: string, chat: number | null, provider: string, query: string) => Promise<NotionPage[]> };

export function appendNotionPage(draft: string, page: NotionPage) {
  const title = page.title.replace(/\s+/g, " ").replace(/[\\[\]]/g, "\\$&");
  const link = `[${title}](${page.url})`;
  return draft ? `${draft}\n${link}` : link;
}

export function useNotionPages(search: (query: string) => Promise<NotionPage[]>) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [pages, setPages] = useState<NotionPage[]>([]);
  const [status, setStatus] = useState("");
  const request = useRef(0);
  function change(value: string) {
    request.current++;
    setQuery(value);
    setPages([]);
    setStatus("");
  }
  function toggle() {
    change("");
    setOpen(!open);
  }
  async function submit() {
    if (!query.trim()) return;
    const current = ++request.current;
    setPages([]);
    setStatus("Searching…");
    try {
      const found = await search(query);
      if (current !== request.current) return;
      setPages(found);
      setStatus(found.length ? "" : "No pages found.");
    } catch (error) {
      if (current === request.current) setStatus(error instanceof Error ? error.message : "Notion search failed.");
    }
  }
  return { open, query, pages, status, change, toggle, submit };
}
