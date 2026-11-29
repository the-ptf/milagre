import { useSyncExternalStore } from "react";
import { browserTabOfContents } from "./browser-webviews.ts";

export type LoginOffer = { token: string; origin: string; username: string; update: boolean; open: boolean };
export type PasswordWarning = { standing: boolean };

let offers = new Map<string, LoginOffer>();
let warnings = new Map<string, PasswordWarning>();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

function set(next: Map<string, LoginOffer>, nextWarnings = warnings) {
  offers = next;
  warnings = nextWarnings;
  for (const listener of listeners) listener();
}

export function listenToLoginOffers(): () => void {
  const bridge = window.milagreBrowserPanel;
  const offStore =
    bridge?.onSaveLogin?.((offer) => {
      const tabId = browserTabOfContents(offer.from);
      if (!tabId) return;
      const stale = offers.get(tabId);
      if (stale) void bridge.dismissLogin?.(stale.token).catch(() => {});
      set(new Map(offers).set(tabId, { token: offer.token, origin: offer.origin, username: offer.username, update: offer.update, open: true }));
    }) ?? (() => {});
  const offWarn =
    bridge?.onPasswordWarning?.((warning) => {
      const tabId = browserTabOfContents(warning.from);
      if (tabId) set(offers, new Map(warnings).set(tabId, { standing: warning.standing }));
    }) ?? (() => {});
  return () => {
    offStore();
    offWarn();
  };
}

export function usePasswordWarning(tabId: string): PasswordWarning | undefined {
  return useSyncExternalStore(subscribe, () => warnings.get(tabId));
}

export function removePasswordWarning(tabId: string) {
  if (!warnings.has(tabId)) return;
  const next = new Map(warnings);
  next.delete(tabId);
  set(offers, next);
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
