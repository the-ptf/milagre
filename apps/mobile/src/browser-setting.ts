import { useSyncExternalStore } from "react";
import { readInternalBrowser, saveInternalBrowser } from "./hosts-native";
import { listenerSet } from "./shared-value.ts";

let enabled = true;
let revision = 0;
let writes = Promise.resolve();
const { notify, subscribe } = listenerSet();
void readInternalBrowser().then((saved) => {
  if (revision) return;
  enabled = saved;
  notify();
});

export function useInternalBrowser(): [boolean, (next: boolean) => Promise<void>] {
  return [
    useSyncExternalStore(subscribe, () => enabled),
    async (on) => {
      const previous = enabled;
      const change = ++revision;
      enabled = on;
      notify();
      const write = writes.catch(() => {}).then(() => saveInternalBrowser(on));
      writes = write;
      try {
        await write;
      } catch (error) {
        if (revision === change) {
          enabled = previous;
          notify();
        }
        throw error;
      }
    },
  ];
}
