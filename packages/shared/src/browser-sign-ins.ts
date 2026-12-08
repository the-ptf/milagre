import { ago } from "./main-sync.ts";

export const SIGN_INS_TITLE = "Sign-ins";
export const SIGN_OUT = "Sign out";
export const SIGNING_OUT = "Signing out…";
export const SIGNED_OUT = "Signed out";

/** A row's line: whose pages it signs out. `computer` is null for this Mac. */
export function signOutHint(computer: string | null): string {
  return computer
    ? `Signs the Browser panel pages of ${computer}'s Chats out of every site, and clears their cookies and site data.`
    : "Signs the Browser panel pages of this Mac's Chats out of every site, and clears their cookies and site data.";
}

export const SIGN_INS_FOOTER = "Sign out clears the cookies and site data of a computer's Chats' Browser panel pages, so they sign in to every site again.";

/** One Browser panel session on a Mac, as browser:sign-ins lists it: this Mac's ("local", name null) or a computer's. */
export type BrowserSignIns = { sessions: { id: string; name: string | null }[]; imported?: ImportedProfile[] };

/** A browser profile whose sign-ins were imported, newest first. `from` is "Browser · profile", `at` milliseconds. */
export type ImportedProfile = { from: string; at: number; sites: string[] };

/** A browser profile on the computer, with its app's icon as a data URL. `blocked` means macOS keeps Milagre from listing that browser's profiles. */
export type SignInSource = {
  id: string;
  browser: string;
  profile: string;
  kind: "safari" | "chromium" | "firefox";
  lastUsed: boolean;
  icon: string | null;
  blocked?: boolean;
  /** "keychain" when importing makes macOS ask to unlock the browser's cookies; absent where the key unlocks silently, as on Windows. */
  prompt?: "keychain";
};

export const IMPORTED_TITLE = "Imported sign-ins";
export const SIGN_IN_IMPORT_ROW = "Import sign-ins";
export const SIGN_IN_IMPORT_INTRO =
  "Bring the sign-ins of a browser profile on this computer into the Browser panel, so your sites open signed in and agents can use them. They stay on this computer.";
export const SIGN_IN_IMPORT_BUTTON = "Import from a browser…";
export const SIGN_IN_IMPORT_ON_PHONE = "Import sign-ins from Milagre on your computer.";

const sitesCount = (count: number) => `${count} ${count === 1 ? "site" : "sites"}`;

/**
 * The imported profiles a host answers with, for a phone that may be paired with an older host: that one lists one
 * `{ site, from, at }` row per site, which this groups under the profile it came from.
 */
export function importedProfiles(raw: unknown): ImportedProfile[] {
  const byProfile = new Map<string, ImportedProfile>();
  for (const entry of Array.isArray(raw) ? (raw as Record<string, unknown>[]) : []) {
    if (typeof entry?.from !== "string") continue;
    const listed = Array.isArray(entry.sites) ? entry.sites : typeof entry.site === "string" ? [entry.site] : [];
    const sites = listed.filter((site): site is string => typeof site === "string");
    const known = byProfile.get(entry.from);
    if (known) known.sites.push(...sites.filter((site) => !known.sites.includes(site)));
    else byProfile.set(entry.from, { from: entry.from, at: Number(entry.at) || 0, sites });
  }
  return [...byProfile.values()];
}

export function importedLine(item: ImportedProfile, now: number): string {
  return `${sitesCount(item.sites.length)} · ${ago(item.at, now)}`;
}

export function forgetImportedConfirm(item: ImportedProfile): string {
  return `Sign out of the ${sitesCount(item.sites.length)} imported from ${item.from}? The Browser panel forgets their cookies and site data.`;
}

/** The label of a profile in the From picker: Safari has one, others name the profile. */
export function signInSourceLabel(source: SignInSource): string {
  if (source.kind === "safari" || source.blocked) return source.browser;
  return `${source.browser} · ${source.profile}`;
}

export const SIGN_IN_IMPORT_DIALOG = {
  title: "Import sign-ins from your browser",
  from: "From",
  lastUsed: "Last used",
  loading: "Looking for browsers…",
  noSources: "No other browser was found on this computer.",
  whole: "Every site this profile is signed in to comes in, and agents in this computer's Chats can use those sessions.",
  stays: "Nothing leaves this computer.",
  keychain: (browser: string) => `macOS may ask for your Mac login password to unlock ${browser}'s cookies. Enter it and choose Allow.`,
  safari: "Safari keeps its cookies behind Full Disk Access, which macOS may ask you to turn on for Milagre.",
  readable: (browser: string) => `Milagre can now read ${browser}. Check the profile above, then click Import.`,
  openSettings: "Open System Settings",
  action: "Import",
  importing: "Importing…",
  cancel: "Cancel",
  result: "Imported sign-ins",
  resultLine: (sites: number, from: string) =>
    sites
      ? `Brought in your sign-ins for ${sitesCount(sites)} from ${from}. Pages open signed in now, for you and agents.`
      : `${from} had no sign-ins to bring in.`,
  failedLine: (count: number) => `${count} ${count === 1 ? "cookie" : "cookies"} couldn't be read and stayed out.`,
  done: "Done",
  panelButton: "Import sign-ins from your browser",
} as const;

export const SAVE_LOGIN = {
  title: (site: string, update: boolean) => (update ? `Update password for ${site}?` : `Save login for ${site}?`),
  username: "Username",
  noUsername: "No username",
  password: "Password",
  scope: "Agents can use it in",
  allProjects: "All Projects",
  thisProject: "This Project",
  note: (site: string) => `Agents fill it only on ${site} and never see the password.`,
  never: "Never for this site",
  notNow: "Not now",
  save: "Save",
  update: "Update",
  dismiss: "Dismiss",
  reopen: "Save login",
  saved: (site: string, replaced: boolean) => (replaced ? `Updated the login for ${site}` : `Saved the login for ${site}`),
} as const;

export const PASSWORD_WARNING = {
  title: "An agent ran code on this page",
  body: (standing: boolean) =>
    standing
      ? "Its script runs on every page in this tab and can read the password you type. Open the site in a new tab before you sign in."
      : "That code can still be on the page and read the password you type. Reload before you sign in.",
  reload: "Reload",
  dismiss: "Dismiss",
} as const;
