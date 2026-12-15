import type { HostUpdate } from "@milagre/shared/app-update";
import type { UpdateTarget } from "@milagre/shared/computer-updates";

export type ComputerUpdatesBridge = {
  /** Settings › About: install a downloaded update by itself once no Chat or Routine runs and the Mac sits unused for 5 minutes. Kept by the host, so a paired desktop or the phone flips it too. */
  readAutoUpdate: () => Promise<{ autoUpdate: boolean }>;
  saveAutoUpdate: (value: boolean) => Promise<{ autoUpdate: boolean }>;
  /** The switch changed, here or from another device. */
  onAutoUpdate: (callback: (value: { autoUpdate: boolean }) => void) => () => void;
  /**
   * A paired computer's Computer page (and the phone): the update of the desktop app open on that computer and the
   * version it runs, through its host; null while no desktop app is open there. This Mac's own window uses getUpdateState.
   */
  readHostUpdate: () => Promise<HostUpdate>;
  /** Starts a check there and answers at once with the check begun; readHostUpdate follows it. */
  checkHostUpdate: () => Promise<HostUpdate>;
  /** Restarts Milagre there to install a downloaded update; rejects when none is ready. Running Chats resume after the restart. */
  installHostUpdate: { (): Promise<HostUpdate>; (version: string): Promise<HostUpdate | { delivery: "unknown" }> };
  getInstallOutcome: UpdateTarget["outcome"];
  installProviderOffer: UpdateTarget["install"];
  installUpdate: (version?: string) => Promise<void>;
  holdUpdateQuit?: (pending: boolean) => boolean;
};
