import type { SavedHost } from "./hosts-store.ts";
import type { PushPreferences, PushStore } from "./push-store.ts";
import { isChatScope } from "./chat-scope.ts";
import { parseNotificationChime } from "@milagre/shared/notification-chimes";
import { ANGELO_NOTICE_CHAT } from "@milagre/shared/orchestrator";

export type PushView = { hostId: string; chatId: string } | null;
export type NotificationTarget = { host: SavedHost; projectPath: string; sessionId: number; eventId: string };
export function notificationTarget(value: unknown, hosts: SavedHost[]): NotificationTarget | null {
  const data = value as Record<string, unknown> | null;
  if (
    !data ||
    data.kind !== "milagre-chat" ||
    typeof data.hostId !== "string" ||
    !isChatScope(data.projectPath) ||
    data.projectPath.length > 4096 ||
    data.projectPath.includes("\0") ||
    !Number.isSafeInteger(data.sessionId) ||
    Number(data.sessionId) < 1 ||
    typeof data.eventId !== "string" ||
    data.eventId.length > 128
  )
    return null;
  const host = hosts.find((host) => host.id === data.hostId);
  return host ? { host, projectPath: data.projectPath, sessionId: Number(data.sessionId), eventId: data.eventId } : null;
}
/** The computer of a notification about Angelo's conversation, which opens the conversation, not a Chat. */
export function angeloNotificationHost(value: unknown, hosts: SavedHost[]): SavedHost | null {
  const data = value as Record<string, unknown> | null;
  if (!data || data.kind !== "milagre-angelo" || typeof data.hostId !== "string" || typeof data.eventId !== "string" || data.eventId.length > 128) return null;
  return hosts.find((host) => host.id === data.hostId) ?? null;
}
export const SHEETS_OVER_CHAT = new Set([
  "confirm-sheet",
  "prompt-sheet",
  "choice-sheet",
  "chime-sheet",
  "add-computer",
  "link-projects",
  "link-chat",
  "choose-projects",
  "context-sheet",
  "permission-sheet",
  "model-sheet",
  "agents",
  "ports-sheet",
  "documents-sheet",
  "browser-sheet",
  "activity",
  "background",
  "handoff-brief",
  "routine-form",
  "viewer",
]);
/** Angelo's conversation, open on the phone: its replies don't notify while it shows. */
export function viewedAngelo(path: string, hostId: string | undefined): PushView {
  return path === "/orchestrator" && hostId ? { hostId, chatId: ANGELO_NOTICE_CHAT } : null;
}
/** What the phone shows, kept under a sheet over it. Angelo's conversation belongs to Angelo's computer (`angelo`), not the open Chat's. */
export function viewedChat(path: string, chat: PushView, previous: PushView, connected: string | undefined, angelo: string | null = null): PushView {
  if (path === "/chat" || path === "/orchestrator") return chat;
  const owner = previous?.chatId === ANGELO_NOTICE_CHAT ? angelo : connected;
  return previous && previous.hostId === owner && SHEETS_OVER_CHAT.has(path.slice(1)) ? previous : null;
}
export function shouldPresentNotification(value: unknown, view: PushView) {
  const data = value as Record<string, unknown> | null;
  if (view && data?.kind === "milagre-angelo") return !(data.hostId === view.hostId && view.chatId === ANGELO_NOTICE_CHAT);
  return !(view && data?.kind === "milagre-chat" && data.hostId === view.hostId && `${data.projectPath}#${data.sessionId}` === view.chatId);
}

type Native = { available(): string; permission(): Promise<boolean>; requestPermission(): Promise<boolean | "settings">; token(): Promise<string> };
type Dependencies = {
  store: PushStore;
  hosts(): Promise<SavedHost[]>;
  forgetHost?(host: SavedHost): Promise<void>;
  native: Native;
  call(host: SavedHost, method: string, args: unknown[]): Promise<unknown>;
  onError?(message: string): void;
};
export function createPushController({ store, hosts, forgetHost = async () => {}, native, call, onError = () => {} }: Dependencies) {
  let version = 0;
  let work: Promise<unknown> = Promise.resolve();
  const forgotten = new Map<string, SavedHost>();
  let viewed: PushView = null;
  const ordered = <T>(task: () => Promise<T>) => {
    const next = work.then(task);
    work = next.catch(() => {});
    return next;
  };
  async function drain() {
    const state = await store.read();
    for (const host of state.pending) {
      if (host.forgotten) await forgetHost(host);
      const current = (await hosts()).find((item) => item.id === host.id) || host;
      try {
        await call(current, "push:unregister", [{ deviceId: state.deviceId }]);
        await store.unregistered(host);
      } catch {
        onError(`Notifications may continue from ${host.name} until it reconnects. Removal will retry when you open Milagre.`);
      }
    }
  }
  async function sync(current: number) {
    await drain();
    const state = await store.read();
    if (!state.enabled || !state.token || current !== version) return;
    const saved = await hosts();
    for (const host of saved) {
      if (current !== version) return;
      const removed = forgotten.get(host.id);
      if (removed && removed.token === host.token && removed.lastUsed === host.lastUsed) continue;
      if (state.pending.some((item) => item.id === host.id)) continue;
      await store.registered(host);
      if (current !== version) return;
      try {
        if (state.schedule) {
          const status = (await call(host, "daemon:status", [])) as { capabilities?: string[] } | null;
          if (!status?.capabilities?.includes("mobile-push-schedule-v1")) {
            await call(host, "push:unregister", [{ deviceId: state.deviceId }]);
            onError(`Update Milagre on ${host.name} to use notification schedules. Notifications from it are paused until it supports your schedule.`);
            continue;
          }
        }
        await call(host, "push:register", [
          {
            deviceId: state.deviceId,
            token: state.token,
            hostId: host.id,
            notifyWhenWaiting: state.notifyWhenWaiting,
            notifyOnCompletion: state.notifyOnCompletion,
            chime: parseNotificationChime(state.chime),
            schedule: state.schedule ?? null,
          },
        ]);
      } catch {
        onError(`Could not enable notifications from ${host.name}. Check that it is online and running the latest Milagre. Registration will retry.`);
      }
    }
  }
  const controller = {
    async enable() {
      const current = ++version;
      const unavailable = native.available();
      if (unavailable) throw new Error(unavailable);
      const permission = await native.requestPermission();
      if (permission === "settings") return;
      if (!permission) throw new Error("Notifications are off in system Settings. Allow notifications for Milagre, then try again.");
      const token = await native.token();
      await ordered(async () => {
        if (current !== version) return;
        await store.update({ enabled: true, token });
        await sync(current);
      });
    },
    disable() {
      version++;
      return ordered(async () => {
        await store.disable();
        viewed = null;
        await drain();
      });
    },
    preferences(preferences: Partial<PushPreferences>) {
      return ordered(async () => {
        await store.update(preferences);
        await sync(version);
      });
    },
    async refresh() {
      const current = version;
      const state = await store.read();
      if (!state.enabled) {
        await ordered(drain);
        return;
      }
      if (native.available()) return;
      if (!(await native.permission())) {
        if (current === version) await controller.disable();
        return;
      }
      const token = await native.token();
      await ordered(async () => {
        if (current !== version) return;
        await store.update({ token });
        await sync(current);
      });
    },
    forget(host: SavedHost) {
      version++;
      forgotten.set(host.id, host);
      return store.forget(host);
    },
    focus(view: PushView) {
      return ordered(async () => {
        const state = await store.read();
        const previous = viewed;
        viewed = view;
        if (!state.enabled) return;
        if (previous && previous.hostId !== view?.hostId) {
          const old = state.registered.find((host) => host.id === previous.hostId);
          if (old) await call(old, "push:focus", [{ deviceId: state.deviceId, chatId: null }]).catch(() => {});
        }
        if (view) {
          const host = state.registered.find((host) => host.id === view.hostId);
          if (host) await call(host, "push:focus", [{ deviceId: state.deviceId, chatId: view.chatId }]).catch(() => {});
        }
      });
    },
  };
  return controller;
}
