/** The Browser panel's Save login and Import sign-ins calls (electron/browser-login-capture.cjs, browser-session-import.cjs). */
type BrowserPanelSignIns = {
  onSaveLogin?: (callback: (offer: { from: number; token: string; origin: string; username: string; update: boolean }) => void) => () => void;
  onPasswordWarning?: (callback: (warning: { from: number; standing: boolean }) => void) => () => void;
  saveLogin?: (token: string, options?: { projectPath?: string }) => Promise<{ name: string; replaced: boolean }>;
  dismissLogin?: (token: string) => Promise<{ dismissed: boolean }>;
  neverSaveLogin?: (token: string) => Promise<{ never: boolean }>;
  importSources?: () => Promise<{ id: string; browser: string; profile: string; kind: "safari" | "chromium" | "firefox"; prompt?: "keychain" }[]>;
  importSites?: (sourceId: string) => Promise<{ site: string; cookies: number }[]>;
  importSessions?: (request: { source: string; sites: string[] }) => Promise<{ sites: { site: string; imported: number; failed: number }[] }>;
  importedSites?: () => Promise<{ site: string; from: string; at: number }[]>;
  forgetImported?: (site: string) => Promise<unknown>;
  openFullDiskAccess?: () => Promise<unknown>;
};

/** The Browser panel bridge the preload exposes on `window.milagreBrowserPanel` (electron/preload.cjs). */
export type BrowserPanelBridge = {
  partition: string;
  /** A page asked for a new window; `from` is its webContents id. */
  onOpenTab: (callback: (request: { from: number; url: string }) => void) => () => void;
  /** ⌘L, ⌘R or ⌘W pressed inside the page with webContents id `from`. */
  onKey: (callback: (request: { from: number; key: "l" | "r" | "w" }) => void) => () => void;
  /** The agent opened a page in a Chat's Browser panel (browser_open). */
  onOpenUrl?: (callback: (request: { chatKey: string; url: string }) => void) => () => void;
  onClosePage?: (callback: (request: { contentsId: number; chatKey: string }) => void) => () => void;
  onCloseChatPages?: (callback: (request: { chatKey: string }) => void) => () => void;
  /**
   * A page with webContents id `from` started or stopped being viewed from the phone or another computer, or its
   * viewer's size changed: `viewport` is the size it lays out at while parked, null for its own.
   */
  onViewed?: (callback: (request: { from: number; viewed: boolean; viewport?: { width: number; height: number } | null }) => void) => () => void;
  /** The panel's pages in this window, each webview's webContents id and its Chat, for the host's browser service. */
  setPages: (pages: { contentsId: number; chatKey: string }[]) => Promise<void>;
  /** A PNG data URL of part of the page with webContents id `contentsId`, in its CSS pixels; null if it is gone. */
  capture: (contentsId: number, rect: { x: number; y: number; width: number; height: number }) => Promise<string | null>;
  /**
   * The session a Chat on another computer opens its pages in, with that computer as its proxy: the page draws here
   * and reaches localhost and the web from there. Rejects while the computer can't be reached.
   */
  remotePartition?: (chatKey: string) => Promise<string>;
  /** Signs the pages of this Mac's Chats ("local") or of one computer's out of every site; open ones reload. */
  clearSignIns?: (computerId: string) => Promise<{ cleared: true }>;
} & BrowserPanelSignIns;
