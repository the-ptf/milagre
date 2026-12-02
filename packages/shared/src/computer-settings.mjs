export const COMPUTERS_BETA_LABEL = "Computers";
export const COMPUTERS_BETA_DESCRIPTION =
  "Memory, processor and disk on each computer: the toolbar item, All computers and each computer's page in Settings, and the automatic clean up and pause. Off, none of it shows or runs on this computer.";
export const COMPUTER_DEFAULTS = Object.freeze({
  enabled: false,
  warn: 80,
  cleanup: 90,
  autoClean: false,
  notifyMemory: true,
  toolbar: "full",
  startWhereRoom: false,
  backgroundPriority: false,
  autoPause: false,
  pauseCpu: 85,
  pauseAction: "pause",
  idleMinutes: 30,
  diskAuto: false,
  diskFloor: 25,
  notifyDisk: false,
  protectedPaths: [],
});
const percent = (value, fallback, min, max) => Math.max(min, Math.min(max, typeof value === "number" && Number.isFinite(value) ? Math.round(value) : fallback));
const flag = (value, fallback) => (typeof value === "boolean" ? value : fallback);
export function normalizeComputerSettings(value) {
  const warn = percent(value?.warn, COMPUTER_DEFAULTS.warn, 50, 90);
  return {
    enabled: flag(value?.enabled, false),
    warn,
    cleanup: percent(value?.cleanup, COMPUTER_DEFAULTS.cleanup, warn + 5, 95),
    autoClean: flag(value?.autoClean, false),
    notifyMemory: flag(value?.notifyMemory, true),
    toolbar: value?.toolbar === "minimal" || value?.toolbar === "off" ? value.toolbar : "full",
    startWhereRoom: flag(value?.startWhereRoom, false),
    backgroundPriority: flag(value?.backgroundPriority, false),
    autoPause: flag(value?.autoPause, false),
    pauseCpu: Math.round(percent(value?.pauseCpu, COMPUTER_DEFAULTS.pauseCpu, 50, 95) / 5) * 5,
    pauseAction: value?.pauseAction === "stop" ? "stop" : "pause",
    idleMinutes: Number.isInteger(value?.idleMinutes) && value.idleMinutes >= 1 && value.idleMinutes <= 1440 ? value.idleMinutes : 30,
    diskAuto: flag(value?.diskAuto, false),
    diskFloor: Math.round(percent(value?.diskFloor, COMPUTER_DEFAULTS.diskFloor, 5, 100) / 5) * 5,
    notifyDisk: flag(value?.notifyDisk, false),
    protectedPaths: Array.isArray(value?.protectedPaths) ? value.protectedPaths.filter((entry) => typeof entry === "string" && entry).slice(0, 100) : [],
  };
}
/** Share of memory in use, 0 to 100. Where the host reads the kernel's pressure level, `available` already reflects it. */
export function memoryPercent(memory) {
  return memory?.total > 0 ? Math.round((1 - Math.min(memory.available, memory.total) / memory.total) * 100) : null;
}
