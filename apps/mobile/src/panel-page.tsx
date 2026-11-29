import { createContext, useCallback, useContext, useMemo, type ComponentType } from "react";
import { View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { Activity01Icon, File01Icon, Flowchart01Icon } from "@hugeicons/core-free-icons";
import type { IconData } from "./icons";
import { PanelTab } from "./panel-tab";
import { usePanelTabs, type ChatTab, type PageTab, type PagePath } from "./panel-tabs";

type Page = { params: Record<string, string>; close: () => void };
const PageContext = createContext<Page | null>(null);

/** A page's route params, or the params of the right panel tab it shows in on an iPad. */
export function usePageParams<T extends Record<string, string | undefined>>(): T {
  const page = useContext(PageContext);
  const route = useLocalSearchParams<T>();
  return (page?.params ?? route) as T;
}

/** Closes the page: its right panel tab on an iPad, the sheet elsewhere. */
export function usePageClose(): () => void {
  return useContext(PageContext)?.close ?? router.back;
}

export const useInPanel = () => useContext(PageContext) !== null;

let opened = 0;

/**
 * Opens a Chat's page (a turn's activity, a file, a diagram) in the right panel docked beside the
 * Chat, as the computer shows them; where nothing docks (a phone, a narrow window) it opens as the sheet it always was.
 */
export function openPage(openTab: ((tab: ChatTab) => void) | null | undefined, pathname: PagePath, params: Record<string, string>, title: string) {
  if (openTab) openTab({ kind: "page", target: { pathname, params, title, key: (opened += 1) } });
  else router.push({ pathname, params });
}

/** Previews a file of the Chat's computer (`path`) or a picked one (`uri` and `name`), in the panel on an iPad. */
export function openFile(openTab: ((tab: ChatTab) => void) | null | undefined, params: Record<string, string>) {
  openPage(openTab, "/file-preview", params, params.name || params.path?.split(/[\\/]/).pop() || "File");
}

/** Opens a reply's activity (`message`, scrolled to `stepId`) of Chat `id`. */
export function useOpenActivity(openTab: ((tab: ChatTab) => void) | null | undefined, id: string | undefined) {
  return useCallback(
    (message: string, stepId?: string) => openPage(openTab, "/activity", { id: String(id), message, ...(stepId ? { stepId } : {}) }, "Activity"),
    [openTab, id],
  );
}

export function useOpenFile() {
  const openTab = usePanelTabs();
  return (params: Record<string, string>) => openFile(openTab, params);
}

export function useOpenPage() {
  const openTab = usePanelTabs();
  return (pathname: PagePath, params: Record<string, string>, title: string) => openPage(openTab, pathname, params, title);
}

const ICONS: Record<PagePath, IconData> = {
  "/activity": Activity01Icon,
  "/file-preview": File01Icon,
  "/diagram-sheet": Flowchart01Icon,
};

export function PanelPageTab({ page, selected, onPress }: { page: PageTab; selected: boolean; onPress: () => void }) {
  return <PanelTab label={page.title} icon={ICONS[page.pathname]} tone="ink2" selected={selected} onPress={onPress} />;
}

export function PanelPage({ page, screens, onClose }: { page: PageTab; screens: Record<PagePath, ComponentType>; onClose: () => void }) {
  const Screen = screens[page.pathname];
  const value = useMemo(() => ({ params: page.params, close: onClose }), [page.params, onClose]);
  return (
    <PageContext value={value}>
      <View key={page.key} style={{ flex: 1 }}>
        <Screen />
      </View>
    </PageContext>
  );
}
