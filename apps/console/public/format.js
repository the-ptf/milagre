const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const GB = 1024 ** 3;

export function duration(ms) {
  if (ms < MINUTE) return `${Math.max(0, Math.round(ms / 1000))} s`;
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)} min`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)} h ${Math.floor((ms % HOUR) / MINUTE)} min`;
  return `${Math.floor(ms / DAY)} d`;
}

export function when(time, now) {
  const date = new Date(time);
  const clock = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const day = (value) => new Date(value).toDateString();
  if (day(time) === day(now)) return `Today, ${clock}`;
  if (day(time) === day(now - DAY)) return `Yesterday, ${clock}`;
  return date.toLocaleDateString([], { day: "numeric", month: "short" });
}

export const gigabytes = (bytes) => Math.round(bytes / GB);
export const platformName = (platform) => (platform === "ios" ? "iOS" : "Android");

export function buildTitle(jobs) {
  const names = jobs.map((job) => job.name).join(" ");
  const platforms = [/\b(ios|both)\b/i.test(names) && "iOS", /\b(android|both)\b/i.test(names) && "Android"].filter(Boolean);
  return platforms.length ? `${platforms.join(" and ")} build` : "Phone build";
}
