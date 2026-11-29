import { View } from "react-native";
import { BrowserSheet } from "./browser";
import { PanelHideContext } from "./browser-address";
import type { BrowserTab } from "./panel-tabs";
import type { RightTab } from "./right-tab-bar";

/** A browser the header's Workspace tabs own needs no tab row: its toolbar is the panel's top row, as the computer's beside it. */
export const stripOwns = (shown: RightTab | undefined, browser: BrowserTab | undefined) => shown === "browser" && !!browser?.inStrip;

/** The Chat's browser in the right panel on an iPad; kept mounted while another tab shows, so its pages stay loaded. */
export function DockedBrowser({
  browser,
  shown,
  visible,
  strip,
  onCloseTab,
  onHide,
}: {
  browser: BrowserTab;
  shown: boolean;
  visible: boolean;
  strip: boolean;
  onCloseTab: () => void;
  onHide: () => void;
}) {
  return (
    <View style={{ flex: 1, display: shown ? "flex" : "none" }}>
      <PanelHideContext value={strip ? onHide : null}>
        <BrowserSheet key={`${browser.hostId}:${browser.chatId}`} {...browser} visible={visible && shown} onClose={onCloseTab} />
      </PanelHideContext>
    </View>
  );
}
