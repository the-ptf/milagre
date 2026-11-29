import { useSyncExternalStore } from "react";
import { browserTabOfContents } from "./browser-webviews.ts";

export type LoginOffer = { token: string; origin: string; username: string; update: boolean; open: boolean };

let offers = new Map<string, LoginOffer>();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

function set(next: Map<string, LoginOffer>) {
  offers = next;
  for (const listener of listeners) listener();
}

export function listenToLoginOffers(): () => void {
  return (
    window.milagreBrowserPanel?.onSaveLogin?.((offer) => {
      const tabId = browserTabOfContents(offer.from);
      if (!tabId) return;
      const stale = offers.get(tabId);
      if (stale) void window.milagreBrowserPanel?.dismissLogin?.(stale.token).catch(() => {});
      set(new Map(offers).set(tabId, { token: offer.token, origin: offer.origin, username: offer.username, update: offer.update, open: true }));
    }) ?? (() => {})
  );
}

export function useLoginOffer(tabId: string): LoginOffer | undefined {
  return useSyncExternalStore(subscribe, () => offers.get(tabId));
}

export function setLoginOfferOpen(tabId: string, open: boolean) {
  const offer = offers.get(tabId);
  if (offer && offer.open !== open) set(new Map(offers).set(tabId, { ...offer, open }));
}

export function removeLoginOffer(tabId: string) {
  if (!offers.has(tabId)) return;
  const next = new Map(offers);
  next.delete(tabId);
  set(next);
}
