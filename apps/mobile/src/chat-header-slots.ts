import { OPEN_ARTIFACT, OPEN_PARADISE } from "./artifact-pages.ts";
import type { MenuSection } from "./primitives/menu.ts";

const PHONE_HEADER_SLOTS = 2;
export const OPEN_BROWSER = "open-browser";
export const OPEN_TABS = "open-tabs";

export type Slot = "pr" | typeof OPEN_PARADISE | typeof OPEN_ARTIFACT | typeof OPEN_BROWSER | typeof OPEN_TABS;
export type Slots = { shown: Slot[]; overflow: Slot[]; room?: number };
type MenuItem = MenuSection["items"][number];

/** The ⋯ menu items that become their own buttons where a side rail has room for them, in this order. */
const RAIL_ITEMS = ["changes", "agents", "routine", "linear"];

/**
 * The header's action buttons. The phone ranks them (PR, Designs, the Artifact, Browser, then Tabs once two are open) and
 * shows the first two, moving the rest (and Tabs while only one is open) into the ⋯ menu; elsewhere Tabs, Browser and the PR
 * each keep a button. On a side rail with `room` buttons, the phone shows every one that fits beside ⋯.
 */
export function chatHeaderSlots(input: {
  phone: boolean;
  pr: boolean;
  pages: readonly { id: string }[];
  browser: boolean;
  tabs: boolean;
  tabCount: number;
  room?: number;
  close?: boolean;
}): Slots {
  const pick = (pairs: [boolean, Slot][]) => pairs.filter(([on]) => on).map(([, slot]) => slot);
  const page = (id: Slot) => input.pages.some((item) => item.id === id);
  if (!input.phone)
    return {
      shown: pick([
        [input.tabs, OPEN_TABS],
        [input.browser, OPEN_BROWSER],
        [input.pr, "pr"],
      ]),
      overflow: [],
    };
  const ranked = pick([
    [input.pr, "pr"],
    [page(OPEN_PARADISE), OPEN_PARADISE],
    [page(OPEN_ARTIFACT), OPEN_ARTIFACT],
    [input.browser, OPEN_BROWSER],
    [input.tabs && input.tabCount > 1, OPEN_TABS],
  ]);
  const lone = pick([[input.tabs && input.tabCount <= 1, OPEN_TABS]]);
  const extra = Number(!!input.close);
  if (input.room) {
    const all = [...ranked, ...lone];
    const room = Math.max(1, input.room - extra);
    const fit = room - 1;
    return { shown: all.slice(0, fit), overflow: all.slice(fit), room };
  }
  const fit = PHONE_HEADER_SLOTS - extra;
  return { shown: ranked.slice(0, fit), overflow: [...ranked.slice(fit), ...lone] };
}

/** The Chat's own ⋯ items that get a button on a side rail with `slots.room` buttons, after the page buttons and before ⋯. */
export function railMenuItems(menu: MenuSection[], slots: Slots): MenuItem[] {
  const fit = (slots.room ?? 0) - 1 - slots.shown.length;
  if (fit <= 0) return [];
  const items = menu[0]?.items.filter((item) => RAIL_ITEMS.includes(item.id)) ?? [];
  return items.toSorted((a, b) => RAIL_ITEMS.indexOf(a.id) - RAIL_ITEMS.indexOf(b.id)).slice(0, fit);
}

/** The ⋯ menu without the pages and items that have a button or empty sections, and with the overflowed actions at the top. */
export function phoneMenu(menu: MenuSection[], slots: Slots, labels: { pr: number | null; tabs: number }, buttons: readonly MenuItem[] = []) {
  const extra: MenuSection["items"] = slots.overflow.flatMap((slot) =>
    slot === "pr" && labels.pr !== null
      ? [{ id: "pr", title: `Pull request #${labels.pr}`, systemImage: "arrow.triangle.pull" }]
      : slot === OPEN_BROWSER
        ? [{ id: OPEN_BROWSER, title: "Browser", systemImage: "globe" }]
        : slot === OPEN_TABS
          ? [{ id: OPEN_TABS, title: "Tabs", systemImage: "square.on.square", subtitle: String(labels.tabs) }]
          : [],
  );
  const shown = new Set<string>([...slots.shown, ...buttons.map((item) => item.id)]);
  return menu
    .map((section, index) => ({
      ...section,
      items: [...(index === 0 ? extra : []), ...section.items.filter((item) => !shown.has(item.id))],
    }))
    .filter((section) => section.items.length > 0);
}

/** The Chat info the phone title opens: rename, the changes, the branch and the PR. */
export function chatInfoSection(input: {
  phone: boolean;
  hasChat: boolean;
  home: boolean;
  diff: { added: number; removed: number } | null | undefined;
  branch: string;
  pr: { number: number } | null | undefined;
}): MenuSection[] {
  if (!input.phone) return [];
  const items: MenuSection["items"] = [
    ...(input.hasChat ? [{ id: "rename", title: "Rename", systemImage: "pencil" }] : []),
    ...(input.home
      ? []
      : [
          {
            id: "changes",
            title: "View changes",
            systemImage: "doc.text.magnifyingglass",
            subtitle: input.diff ? `+${input.diff.added} −${input.diff.removed}` : undefined,
          },
        ]),
    ...(input.branch && !input.home ? [{ id: "branch", title: input.branch, systemImage: "arrow.triangle.branch", disabled: true }] : []),
    ...(input.pr ? [{ id: "pr", title: `Pull request #${input.pr.number}`, systemImage: "arrow.triangle.pull" }] : []),
  ];
  return items.length ? [{ items }] : [];
}

/** The Chat info items the phone title opens; the rest of what it opens belongs to the Subchat family. */
export const isChatInfoItem = (id: string) => id === "rename" || id === "changes" || id === "branch" || id === "pr";
