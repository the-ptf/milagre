import type { ComputerItemKind, ComputerResources } from "@milagre/shared/computer-resources";
import type { ComputerSettings } from "@milagre/shared/computer-settings";

export type FreeState = "quitting" | "forcing" | "ok" | "forced" | "busy" | "refused" | "skipped" | "failed";
export type FreeResult = {
  id: string;
  kind: ComputerItemKind;
  chatId: string | null;
  title: string;
  port?: number;
  command?: string;
  pid: number;
  bytes: number;
  state: FreeState;
  /** A dev server that can be started again with `restartComputerItem`. */
  restartable?: boolean;
  error?: string;
};

export type DiskItem = {
  id: string;
  /** "safe": comes back on its own, deleted. "review": moved to the Trash, can be undone. */
  group: "safe" | "review";
  title: string;
  detail: string;
  bytes: number;
  /** Checked by default. */
  on: boolean;
  /** Why it can't be selected: local edits, edited this week, commits not sent, protected. */
  lock: string | null;
};
export type DiskCheck = { items: DiskItem[]; checkedAt: number | null; canGo: number; history: { thisMonth: number; lastClean: number | null } };

/** Settings › Computers: what runs on a computer, and the actions on it. A paired computer's bridge acts on that computer. */
type ComputerNotice = { kind: "disk"; bytes: number } | { kind: "busy"; action: "paused" | "stopped"; what: string; chat: string | null };

export type ComputersBridge = {
  /** Memory, CPU and disk. `items` adds what runs on the computer by owner; `focused` Chats are never idle; `idleMinutes` is how quiet an item must be to count as idle (the saved setting by default). */
  readComputerResources: (options?: { fresh?: boolean; items?: boolean; focused?: string[]; idleMinutes?: number }) => Promise<ComputerResources>;
  /** Stops the items asked for by id (the idle ones when none): SIGTERM, then SIGKILL after 5 s. A Chat with a turn running is never touched. */
  freeComputerItems: (request?: {
    ids?: string[];
    focused?: string[];
    idleMinutes?: number;
    idleOnly?: boolean;
  }) => Promise<{ results: FreeResult[]; freed: number; before: number | null; after: number | null }>;
  /** SIGSTOP or SIGCONT for a Terminal or dev server: frees CPU, keeps memory. */
  pauseComputerItem: (request: { id: string; paused: boolean }) => Promise<{ id: string; paused: boolean }>;
  reportComputerFocus: (request: { focused: string[] }) => Promise<null>;
  /** Starts a dev server stopped from here again, in a new Terminal of its Chat. */
  restartComputerItem: (request: { id: string }) => Promise<{ id: string }>;
  /** Milagre Clean: what can leave the disk, from rules alone. `fresh` checks again instead of answering the last check. */
  checkComputerDisk: (options?: { fresh?: boolean }) => Promise<DiskCheck>;
  /** Deletes or moves to the Trash the checked items asked for by id; locked and protected ones are refused. */
  cleanComputerDisk: (request: { ids: string[] }) => Promise<
    DiskCheck & {
      freed: number;
      /** Bytes moved to the Trash: not free until it is emptied. */
      trashed: number;
      results: Array<{ id: string; state: "done" | "partial" | "locked"; bytes?: number; trashed?: boolean; reason?: string; error?: string }>;
    }
  >;
  /** Puts back items moved to the Trash by the last clean. */
  undoComputerDisk: (request: { ids: string[] }) => Promise<DiskCheck & { restored: string[] }>;
  /** Shows an item in Finder (Files elsewhere) on that computer. */
  revealComputerDisk: (request: { id: string }) => Promise<{ id: string }>;
  /** Disk: once a day when 20 GB or more can go and the notice is on. Busy: each time the automatic pause pauses or stops something. */
  onComputerNotice: (callback: (notice: ComputerNotice) => void) => () => void;
  /** One item at a time while `freeComputerItems` runs. */
  onComputerProgress: (callback: (event: { id: string; state: FreeState }) => void) => () => void;
  readComputerSettings: () => Promise<ComputerSettings>;
  saveComputerSettings: (patch: Partial<ComputerSettings>) => Promise<ComputerSettings>;
  onComputerSettings: (callback: (value: ComputerSettings) => void) => () => void;
};
