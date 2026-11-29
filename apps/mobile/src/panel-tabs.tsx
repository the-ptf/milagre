import { createContext, useContext } from "react";

export type SimulatorTab = { hostId: string; chatId: string };
/** `inStrip`: opened as a Workspace tab, which the header lists, so the panel's own tab row leaves it out. */
export type BrowserTab = { hostId: string; chatId: string; url?: string; requestId?: number; inStrip?: boolean };
export type DesignsTab = {
  hostId: string;
  chatId: string;
  id: string;
  version?: string;
  chosen?: string;
  html?: boolean;
  /** A page of the Project library: the sheet shows its designs, `id` the one in front. */
  library?: string;
  tab?: string;
  comment?: string;
  requestId?: string;
};
export type PagePath = "/activity" | "/file-preview" | "/diagram-sheet";
/** A Chat's page shown as a right panel tab on an iPad (panel-page.tsx); `key` tells a page opened again from the last. */
export type PageTab = { pathname: PagePath; params: Record<string, string>; title: string; key: number };
export type ChatTab =
  | { kind: "simulator"; target: SimulatorTab }
  | { kind: "designs"; target: DesignsTab }
  | { kind: "browser"; target: BrowserTab }
  | { kind: "page"; target: PageTab };

/**
 * Opens a tab of the Chat's own in the right panel docked beside it (an iPad). Null where those open full screen: a
 * phone, a narrow window, or the Chat open beside the routed one, which leaves the panels to it.
 */
export const PanelTabsContext = createContext<((tab: ChatTab) => void) | null>(null);

export function usePanelTabs() {
  return useContext(PanelTabsContext);
}
