import type { ReactElement } from "react";
import type { IconData } from "./icons";
/** Searchable choices wait here because a native sheet route cannot carry callbacks. */
export type ChoiceItem = {
  id: string;
  title: string;
  subtitle?: string;
  keywords?: string;
  checked?: boolean;
  disabled?: boolean;
  section?: string;
  leading?: ReactElement;
};
type ChoiceRequest = {
  presentation?: "compact";
  title: string;
  placeholder: string;
  emptyLabel: string;
  items: ChoiceItem[];
  icon?: IconData;
  leading?: ReactElement;
  tabs?: { id: string; label: string }[];
  tab?: string;
  load?: (tab: string | undefined, fresh: boolean) => Promise<ChoiceItem[]>;
  /** Asks for matches as the user types, instead of filtering `items`: for a search the computer answers. */
  search?: (query: string) => Promise<ChoiceItem[]>;
  onSelect: (id: string) => void;
};
type ChoiceRequestEntry = Omit<ChoiceRequest, "onSelect"> & { choose: (id: string | null) => void };

let current: ChoiceRequestEntry | null = null;
let present: ((presentation?: ChoiceRequest["presentation"]) => void) | null = null;

export function setChoicePresenter(open: (presentation?: ChoiceRequest["presentation"]) => void) {
  present = open;
}
export function currentChoice() {
  return current;
}

export function showChoiceSheet({ onSelect, load, ...request }: ChoiceRequest) {
  current?.choose(null);
  let done = false;
  const entry: ChoiceRequestEntry = {
    ...request,
    ...(load
      ? {
          load: async (tab, fresh) => {
            const items = await load(tab, fresh);
            entry.items = items;
            entry.tab = tab;
            return items;
          },
        }
      : {}),
    choose(id) {
      if (done) return;
      done = true;
      if (current === entry) current = null;
      if (id !== null && entry.items.some((item) => item.id === id && !item.disabled)) onSelect(id);
    },
  };
  current = entry;
  present?.(entry.presentation);
}
