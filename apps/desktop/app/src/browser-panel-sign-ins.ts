/** The Browser panel's Save login and Import sign-ins calls (electron/browser-login-capture.cjs, browser-session-import.cjs). */
export type BrowserPanelSignIns = {
  onSaveLogin?: (callback: (offer: { from: number; token: string; origin: string; username: string; update: boolean }) => void) => () => void;
  onPasswordWarning?: (callback: (warning: { from: number; standing: boolean }) => void) => () => void;
  saveLogin?: (token: string, options?: { projectPath?: string }) => Promise<{ name: string; replaced: boolean }>;
  dismissLogin?: (token: string) => Promise<{ dismissed: boolean }>;
  neverSaveLogin?: (token: string) => Promise<{ never: boolean }>;
  importSources?: () => Promise<{ id: string; browser: string; profile: string; kind: "safari" | "chromium" | "firefox" }[]>;
  importSites?: (sourceId: string) => Promise<{ site: string; cookies: number }[]>;
  importSessions?: (request: { source: string; sites: string[] }) => Promise<{ sites: { site: string; imported: number; failed: number }[] }>;
  importedSites?: () => Promise<{ site: string; from: string; at: number }[]>;
  forgetImported?: (site: string) => Promise<unknown>;
  openFullDiskAccess?: () => Promise<unknown>;
};
