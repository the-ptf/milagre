import type { ComputerItemKind, ComputerResources } from "@milagre/shared/computer-resources";
import type { ComputerSettings } from "@milagre/shared/computer-settings";

export type FreeState = "quitting" | "forcing" | "ok" | "forced" | "busy" | "refused" | "failed";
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

/** Settings › Computers: what runs on a computer, and the actions on it. A paired computer's bridge acts on that computer. */
export type ComputersBridge = {
  /** Memory, CPU and disk. `items` adds what runs on the computer by owner; `focused` Chats are never idle; `idleMinutes` is how quiet an item must be to count as idle (the saved setting by default). */
  readComputerResources: (options?: { fresh?: boolean; items?: boolean; focused?: string[]; idleMinutes?: number }) => Promise<ComputerResources>;
  /** Stops the items asked for by id (the idle ones when none): SIGTERM, then SIGKILL after 5 s. A Chat with a turn running is never touched. */
  freeComputerItems: (request?: {
    ids?: string[];
    focused?: string[];
    idleMinutes?: number;
  }) => Promise<{ results: FreeResult[]; freed: number; before: number | null; after: number | null }>;
  /** SIGSTOP or SIGCONT for a Terminal or dev server: frees CPU, keeps memory. */
  pauseComputerItem: (request: { id: string; paused: boolean }) => Promise<{ id: string; paused: boolean }>;
  /** Starts a dev server stopped from here again, in a new Terminal of its Chat. */
  restartComputerItem: (request: { id: string }) => Promise<{ id: string }>;
  /** One item at a time while `freeComputerItems` runs. */
  onComputerProgress: (callback: (event: { id: string; state: FreeState }) => void) => () => void;
  readComputerSettings: () => Promise<ComputerSettings>;
  saveComputerSettings: (patch: Partial<ComputerSettings>) => Promise<ComputerSettings>;
  onComputerSettings: (callback: (value: ComputerSettings) => void) => () => void;
};
