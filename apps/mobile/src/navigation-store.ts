import { isChatScope } from "./chat-scope.ts";
/** A Design or page open full screen over the Chat, reopened over it after the app was closed. */
export type OpenViewer = { id: string; kind?: "html"; version?: string };
export type ChatLocation = { hostId: string; projectPath: string; chatId: number; viewer?: OpenViewer };
type Storage = { getItemAsync: (key: string) => Promise<string | null>; setItemAsync: (key: string, value: string) => Promise<void> };
const key = "milagre.last-chat.v1";

export function parseLocation(raw: string | null): ChatLocation | null {
  try {
    const value = JSON.parse(raw || "null");
    if (
      !(value && typeof value.hostId === "string" && value.hostId && isChatScope(value.projectPath) && Number.isSafeInteger(value.chatId) && value.chatId > 0)
    )
      return null;
    const viewer = parseViewer(value.viewer);
    return { hostId: value.hostId, projectPath: value.projectPath, chatId: value.chatId, ...(viewer ? { viewer } : {}) };
  } catch {
    return null;
  }
}

function parseViewer(value: unknown): OpenViewer | null {
  if (!value || typeof value !== "object") return null;
  const { id, kind, version } = value as Record<string, unknown>;
  if (typeof id !== "string" || !id) return null;
  return { id, ...(kind === "html" ? { kind } : {}), ...(typeof version === "string" && version ? { version } : {}) };
}

/** The route params that reopen a saved viewer over its Chat. */
export function viewerParams(location: ChatLocation): Record<string, string> | null {
  const { viewer } = location;
  if (!viewer) return null;
  return {
    hostId: location.hostId,
    chatId: `${location.projectPath}#${location.chatId}`,
    id: viewer.id,
    ...(viewer.kind ? { kind: viewer.kind } : {}),
    ...(viewer.version ? { version: viewer.version } : {}),
  };
}

const sameChat = (a: ChatLocation | null, b: ChatLocation) => !!a && a.hostId === b.hostId && a.projectPath === b.projectPath && a.chatId === b.chatId;

export function createNavigationStore(storage: Storage) {
  let pending = Promise.resolve();
  return {
    async read() {
      try {
        await pending;
        return parseLocation(await storage.getItemAsync(key));
      } catch {
        return null;
      }
    },
    forgetProject(hostId: string, projectPath: string) {
      pending = pending
        .then(async () => {
          const current = parseLocation(await storage.getItemAsync(key));
          if (current?.hostId === hostId && current.projectPath === projectPath) await storage.setItemAsync(key, "null");
        })
        .catch(() => {});
      return pending;
    },
    save(location: ChatLocation) {
      pending = pending
        .then(async () => {
          const current = location.viewer ? null : parseLocation(await storage.getItemAsync(key));
          const viewer = sameChat(current, location) ? current?.viewer : location.viewer;
          await storage.setItemAsync(key, JSON.stringify({ ...location, ...(viewer ? { viewer } : {}) }));
        })
        .catch(() => {});
      return pending;
    },
    /** Notes the viewer open over `chat`, or none, if that Chat is still the one the app reopens. */
    setViewer(chat: ChatLocation, viewer: OpenViewer | null) {
      pending = pending
        .then(async () => {
          const current = parseLocation(await storage.getItemAsync(key));
          if (!current || !sameChat(current, chat)) return;
          const { viewer: _viewer, ...rest } = current;
          await storage.setItemAsync(key, JSON.stringify(viewer ? { ...rest, viewer } : rest));
        })
        .catch(() => {});
      return pending;
    },
  };
}
