export type AppUpdateState = {
  status: "idle" | "checking" | "up-to-date" | "downloading" | "downloaded" | "installing" | "error" | "unavailable";
  version: string | null;
  progress: number;
  error?: string;
  auto?: boolean;
};

/**
 * app-update:state: the update of the desktop app open on that Mac and the version it runs, or null when no desktop app
 * is open there.
 */
export type HostUpdate = (AppUpdateState & { current: string }) | null;

export function updateDescription(update: AppUpdateState | null): string {
  switch (update?.status) {
    case "checking":
      return "Checking for updates…";
    case "up-to-date":
      return "Milagre is up to date.";
    case "downloading":
      return `Downloading ${update.version ? `Milagre ${update.version}` : "update"}… ${Math.round(update.progress)}%`;
    case "downloaded":
      if (update.error) return `${update.error} ${update.version ? `Milagre ${update.version}` : "The update"} is still ready to install.`;
      return `${update.version ? `Milagre ${update.version}` : "The update"} is ready to install.${update.auto ? " Auto update installs it once nothing is running." : ""}`;
    case "installing":
      return "Saving your work and restarting Milagre.";
    case "error":
      return update.error ?? "Couldn't check for updates. Try again.";
    case "unavailable":
      return "Update checks are available in the installed app.";
    default:
      return "Check for the latest Milagre release.";
  }
}

export const updateBusy = (update: AppUpdateState | null) =>
  update?.status === "checking" || update?.status === "downloading" || update?.status === "installing" || update?.status === "unavailable";

export const updateAvailable = (update: AppUpdateState | null) =>
  (update?.status === "downloading" || update?.status === "downloaded") && update.version ? `Update available: v${update.version}` : null;

const RESUME_NOTE = "Running Chats are saved and resume after the restart.";

/** Said beside Install & restart, which restarts at once: no confirmation step follows it. */
export const installNote = (update: AppUpdateState) => (update.status === "downloaded" && !update.auto && !update.error ? RESUME_NOTE : "");

export const noDesktopUpdate = (computer: string) => `Open Milagre on ${computer} to check for updates.`;

/**
 * How long another computer may take to restart into an update before "Restarting" stops showing: longer than its 3 min
 * to prepare plus 1 min to stop its host.
 */
export const RESTART_GIVE_UP_MS = 6 * 60_000;

export const restartLost = (computer: string) => `Milagre on ${computer} hasn't come back from the restart. Open Milagre there to finish the update.`;
