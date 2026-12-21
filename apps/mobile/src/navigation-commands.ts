import { listenerSet } from "./shared-value.ts";
/** What a keyboard shortcut asks of the Chats list on screen; one opened for it picks the request up when it shows. */
export type NavigationCommand = { kind: "new" } | { kind: "search" } | { kind: "chat"; index: number };

const TTL_MS = 3000;
let pending: { command: NavigationCommand; at: number } | null = null;
const listeners = listenerSet();

export function requestNavigation(command: NavigationCommand) {
  pending = { command, at: Date.now() };
  listeners.notify();
}

export function takeNavigation(now = Date.now()): NavigationCommand | null {
  const request = pending;
  pending = null;
  return request && now - request.at <= TTL_MS ? request.command : null;
}

export const subscribeNavigation = listeners.subscribe;
