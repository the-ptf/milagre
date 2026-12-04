import { Directory, File, Paths } from "expo-file-system";
import type { ChatPage } from "./client.ts";
import type { PageDisk } from "./chat-pages.ts";

const folder = new Directory(Paths.document, "chat-pages");
const MAX_CHATS = 60;
const MAX_MESSAGES = 200;
const MAX_CHARS = 2_000_000;

function nameOf(key: string) {
  let hash = 0x811c9dc5;
  let high = 0;
  for (let index = 0; index < key.length; index++) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
    high = (Math.imul(high, 31) + key.charCodeAt(index)) >>> 0;
  }
  return `${high.toString(16)}${hash.toString(16)}.json`;
}

let fileCount: number | undefined;
function prune() {
  const files = folder.list().filter((entry): entry is File => entry instanceof File);
  fileCount = Math.min(files.length, MAX_CHATS);
  if (files.length <= MAX_CHATS) return;
  files.sort((a, b) => (b.modificationTime ?? 0) - (a.modificationTime ?? 0));
  for (const file of files.slice(MAX_CHATS)) file.delete();
}

export const chatPageDisk: PageDisk = {
  async read(key) {
    try {
      const file = new File(folder, nameOf(key));
      if (!file.exists) return null;
      const kept = JSON.parse(await file.text()) as { key?: string; page?: ChatPage };
      const page = kept.page;
      if (kept.key !== key || !Array.isArray(page?.messages)) return null;
      return { ...page, hasMore: page.hasMore || page.total > page.messages.length };
    } catch {
      return null;
    }
  },
  async write(key, page) {
    try {
      const text = JSON.stringify({
        key,
        page: { messages: page.messages.slice(-MAX_MESSAGES), hasMore: page.hasMore || page.messages.length > MAX_MESSAGES, total: page.total },
      });
      if (text.length > MAX_CHARS) return;
      if (!folder.exists) folder.create({ intermediates: true });
      const file = new File(folder, nameOf(key));
      if (!file.exists) {
        file.create();
        if (fileCount !== undefined) fileCount++;
      }
      file.write(text);
      if (fileCount === undefined || fileCount > MAX_CHATS) prune();
    } catch {}
  },
};
