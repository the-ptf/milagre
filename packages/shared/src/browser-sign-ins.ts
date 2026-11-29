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
export type BrowserSignIns = { sessions: { id: string; name: string | null }[]; imported?: ImportedSite[] };

/** A site whose sign-in was imported from a browser on the computer, newest first. `from` is "Browser · profile", `at` milliseconds. */
export type ImportedSite = { site: string; from: string; at: number };

export const IMPORTED_TITLE = "Imported sign-ins";
export const SIGN_IN_IMPORT_ROW = "Import sign-ins";
export const SIGN_IN_IMPORT_INTRO =
  "Bring your sign-ins for a few sites from a browser on this computer, so agents can use them in the Browser panel. Only the sites you pick come in, and they stay on this computer.";
export const SIGN_IN_IMPORT_BUTTON = "Import from a browser…";
export const SIGN_IN_IMPORT_ON_PHONE = "Import sign-ins from Milagre on your computer.";

export function importedLine(item: ImportedSite, now: number): string {
  return `${item.from} · ${ago(item.at, now)}`;
}

export function forgetImportedConfirm(site: string): string {
  return `Sign out of ${site}? The Browser panel forgets its cookies and site data for it.`;
}

export const SIGN_IN_IMPORT_DIALOG = {
  title: "Import sign-ins",
  profile: "Browser profile",
  search: "Search sites",
  noSources: "No other browser was found on this computer.",
  loading: "Reading sites…",
  noSites: "No sites with a sign-in were found in this profile.",
  noMatch: "No site matches.",
  cookies: (count: number) => `${count} ${count === 1 ? "cookie" : "cookies"}`,
  picked: (count: number) => `${count} picked`,
  action: (count: number) => `Import ${count} ${count === 1 ? "site" : "sites"}`,
  tooMany: (max: number) => `Pick at most ${max} sites at a time.`,
  importing: "Importing…",
  fullDiskAccess: "Safari keeps its cookies where only apps with Full Disk Access can read them. Allow Milagre there, then try again.",
  openPrivacy: "Open Privacy & Security",
  keychain: (browser: string) => `macOS will ask to let Milagre read ${browser}'s Safe Storage. Click Allow.`,
  result: "Imported sign-ins",
  imported: (count: number) => `imported ${count}`,
  failed: (count: number) => `${count} failed`,
  done: "Done",
  cancel: "Cancel",
} as const;

export const MAX_SIGN_IN_IMPORT_SITES = 50;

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
