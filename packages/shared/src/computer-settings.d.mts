export declare const COMPUTERS_BETA_LABEL: string;
export declare const COMPUTERS_BETA_DESCRIPTION: string;
export interface ComputerSettings {
  /** Settings › Church › Computers: off hides the toolbar item, All computers and the Computers part of each computer's page, and stops the host's automatic part. */
  enabled: boolean;
  /** Memory in use, in percent, where the toolbar item turns orange and one notification goes out. */
  warn: number;
  /** Where automatic clean up starts, at least `warn` + 5. */
  cleanup: number;
  autoClean: boolean;
  notifyMemory: boolean;
  /** The toolbar item: bar and percent, icon only, or hidden. */
  toolbar: "full" | "minimal" | "off";
  /** New Chats and Orchestrator tasks start on the computer with the most free memory when this one is past `warn`. */
  startWhereRoom: boolean;
  /** Chats you aren't viewing run at background priority (macOS). */
  backgroundPriority: boolean;
  /** Pause the busiest Terminal or dev server that is not in view when the processor averages `pauseCpu` percent or more for 30 s; resume when it eases, or stop it, per `pauseAction`. */
  autoPause: boolean;
  /** Processor use, 50 to 95 in steps of 5, where the automatic pause starts. */
  pauseCpu: number;
  /** What the automatic pause does to what it picks: `pause` freezes it and resumes it when the processor eases; `stop` closes it for good (a dev server can be opened again). */
  pauseAction: "pause" | "stop";
  /** Minutes (1 to 1440) a Chat must be quiet before its processes count as idle. Settings offers 30, 60 and 120; others only come from a hand-edited file or a test. */
  idleMinutes: number;
  /** Clear "Comes back on its own" caches when free disk falls under `diskFloor` GB. */
  diskAuto: boolean;
  diskFloor: number;
  /** Once a day, say when 20 GB or more can go. */
  notifyDisk: boolean;
  /** Places Clean up never touches, beside the built-in ones. */
  protectedPaths: string[];
}
export const COMPUTER_DEFAULTS: Readonly<ComputerSettings>;
export function normalizeComputerSettings(value: unknown): ComputerSettings;
export function memoryPercent(memory?: { total: number; available: number } | null): number | null;
