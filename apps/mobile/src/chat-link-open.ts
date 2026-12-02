import { findLinkedChat, parseChatLink, type ChatLink, type ChatLocation } from "@milagre/shared/chat-link";
import type { SavedHost } from "./hosts-store";

type Call = (host: SavedHost, method: string, args: unknown[]) => Promise<unknown>;

export function chatLinkRoute(path: string): string | null {
  let link: boolean;
  try {
    link = parseChatLink(path) !== null;
  } catch {
    link = true;
  }
  return link ? `/open-chat${path.slice(path.indexOf("?"))}` : null;
}

async function locate(host: SavedHost, request: { path: string; sessionId: number }, call: Call): Promise<ChatLocation> {
  try {
    return (await call(host, "chat:locate", [request])) as ChatLocation;
  } catch (error) {
    const recent = (await call(host, "project:recent", []).catch(() => null)) as { path: string }[] | null;
    if (!Array.isArray(recent)) throw error;
    return recent.some((project) => project.path === request.path) ? { projectPath: request.path, sessionId: request.sessionId } : { missing: "project" };
  }
}

export function findChatOnPhone(link: ChatLink, hosts: readonly SavedHost[], call: Call) {
  const newestFirst = [...hosts].sort((a, b) => b.lastUsed - a.lastUsed);
  return findLinkedChat(link, newestFirst, (host, request) => locate(host, request, call));
}
