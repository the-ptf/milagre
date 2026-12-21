import type { MenuSection } from "./primitives/menu.ts";

export const brainItem = { id: "assistant", title: "Brain", systemImage: "brain" } as const;

/** The phone's Angelo menu: what waits for you, the views with Chat checked, then Brain and settings. */
export function peelSections({ name, needs }: { name: string; needs: number }): MenuSection[] {
  return [
    ...(needs > 0 ? [{ items: [{ id: "waiting", title: "Waiting for you", subtitle: `${needs} waiting`, systemImage: "exclamationmark.bubble" }] }] : []),
    {
      title: "View",
      items: [
        { id: "chat", title: "Chat", systemImage: "bubble.left", checked: true },
        { id: "today", title: "Today", systemImage: "sun.max", checked: false },
        { id: "routines", title: "Routines", systemImage: "clock.arrow.circlepath", checked: false },
      ],
    },
    {
      items: [brainItem, { id: "settings", title: `${name} settings`, systemImage: "gearshape" }],
    },
  ];
}
