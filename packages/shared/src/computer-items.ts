import { formatMemory, type ComputerItem, type ComputerResources } from "./computer-resources.ts";
import { memoryPercent } from "./computer-settings.mjs";

export type PopoverRow = { id: string; icon: "agent" | "browser" | "terminal" | "server"; title: string; detail: string; bytes: number };

/** "30 min", "1 h", "3 h", "2 days": how long an item has been quiet. */
export function idleFor(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${Math.max(1, minutes)} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h` : `${Math.floor(hours / 24)} days`;
}

const KIND_NAME = { agent: "Assistant", browser: "Web page", terminal: "Terminal", server: "Preview", app: "Milagre" } as const;

const titleOf = (item: ComputerItem) => (item.kind === "server" ? `Preview site${item.port ? ` (:${item.port})` : ""}` : (item.chatTitle ?? "a Chat"));
const iconOf = (item: ComputerItem) => (item.kind === "app" ? "agent" : item.kind);

/** What an unused item is called in a list, in plain words: the Chat's title, or "Preview site (:5173)", with what it is and how long it was unused beneath. */
export function idleRow(item: ComputerItem): PopoverRow {
  const quiet = item.orphan ? "its Chat was closed" : `unused for ${idleFor(item.idleFor)}`;
  return { id: item.id, icon: iconOf(item), title: titleOf(item), detail: `${KIND_NAME[item.kind]} · ${quiet}`, bytes: item.bytes };
}

export type BusyRow = PopoverRow & { cpu: number; paused: boolean; pausable: boolean; closable: boolean; working: boolean };

/** What is in use right now, largest processor share first: each with what it is, how busy it is, and what can be done to it. */
export function busyRows(items: ComputerItem[] | undefined): BusyRow[] {
  return (items ?? [])
    .filter((item) => !item.idle && item.kind !== "app")
    .map((item) => {
      const cpu = item.paused ? 0 : Math.round(item.cpu);
      const state = item.running ? "working now" : item.paused ? "paused" : `processor ${cpu}%`;
      return {
        id: item.id,
        icon: iconOf(item),
        title: titleOf(item),
        detail: `${KIND_NAME[item.kind]} · ${state}`,
        bytes: item.bytes,
        cpu,
        paused: item.paused,
        pausable: item.kind === "terminal" || item.kind === "server",
        closable: item.stoppable && !item.running,
        working: item.running,
      };
    })
    .sort((a, b) => b.cpu - a.cpu || b.bytes - a.bytes);
}

export const idleList = (items: ComputerItem[] | undefined) => (items ?? []).filter((item) => item.idle);
export const sizeOf = (items: Array<{ bytes: number }>) => items.reduce((sum, item) => sum + item.bytes, 0);
export const heldBy = (items: ComputerItem[] | undefined, ids: Set<string>) => sizeOf(idleList(items).filter((item) => ids.has(item.id)));

/** A memory reading as the header shows it: percent in use, "9.2 GB of 16 GB", and CPU. */
export function usageLine(resources: ComputerResources) {
  const { memory, cpu } = resources;
  const percent = memoryPercent(memory);
  const used = memory.total - memory.available;
  return { percent, used: `${formatMemory(used)} of ${formatMemory(memory.total)}`, cpu: typeof cpu === "number" ? Math.round(cpu * 100) : null };
}

export type ChatGroup = {
  chatId: string;
  title: string;
  project: string;
  running: boolean;
  items: ComputerItem[];
  bytes: number;
  cpu: number;
  idleFor: number;
};

/** Items grouped by Chat, largest first. Items whose Chat is archived or deleted come back apart, as "No Chat". Milagre's own are left out. */
export function groupByChat(items: ComputerItem[] | undefined): { chats: ChatGroup[]; orphans: ComputerItem[] } {
  const groups = new Map<string, ChatGroup>();
  const orphans: ComputerItem[] = [];
  for (const item of items ?? []) {
    if (item.kind === "app" || !item.chatId) continue;
    if (item.orphan) {
      orphans.push(item);
      continue;
    }
    const group = groups.get(item.chatId) ?? {
      chatId: item.chatId,
      title: item.chatTitle ?? "Chat",
      project: item.project ?? "",
      running: false,
      items: [],
      bytes: 0,
      cpu: 0,
      idleFor: Infinity,
    };
    group.items.push(item);
    group.running ||= item.running;
    group.bytes += item.bytes;
    group.cpu += item.paused ? 0 : item.cpu;
    group.idleFor = Math.min(group.idleFor, item.idleFor);
    groups.set(item.chatId, group);
  }
  return { chats: [...groups.values()].sort((a, b) => b.bytes - a.bytes), orphans: orphans.sort((a, b) => b.bytes - a.bytes) };
}
