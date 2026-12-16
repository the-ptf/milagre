import type { MenuSection } from "./primitives/menu.ts";

const plural = (count: number, one: string) => `${count} ${count === 1 ? one : `${one}s`}`;

/** Desktop's Angelo menu (AngeloPill): who Angelo is, the views with Chat checked, then its Chat and settings. */
export function peelSections({ name, needs, projects, board }: { name: string; needs: number; projects: number | null; board: boolean }): MenuSection[] {
  const about = [projects === null ? null : plural(projects, "Project"), needs > 0 ? `${needs} waiting for you` : null].filter(Boolean).join(" · ");
  return [
    {
      items: [
        { id: "profile", title: name, subtitle: about || undefined, systemImage: "person.crop.circle" },
        ...(needs > 0 ? [{ id: "waiting", title: "Waiting for you", systemImage: "exclamationmark.bubble" }] : []),
      ],
    },
    {
      title: "View",
      items: [
        { id: "chat", title: "Chat", systemImage: "bubble.left", checked: true },
        { id: "today", title: "Today", systemImage: "sun.max", checked: false },
        ...(board ? [{ id: "board", title: "Board", systemImage: "rectangle.split.3x1", checked: false }] : []),
        { id: "routines", title: "Routines", systemImage: "clock.arrow.circlepath", checked: false },
      ],
    },
    {
      items: [
        { id: "assistant", title: `Open ${name}'s Chat`, systemImage: "bubble.left.and.text.bubble.right" },
        { id: "settings", title: `${name} settings`, systemImage: "gearshape" },
      ],
    },
  ];
}
