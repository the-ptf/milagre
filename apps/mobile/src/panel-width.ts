import { readPanelWidth, savePanelWidth } from "./hosts-native";
import { CHANGES_WIDTH } from "./split-width";
import { phoneSetting } from "./device-setting";

// The width the iPad's docked right panel was dragged to, read once and kept on this device. Each window clamps it to the
const useSavedWidth = phoneSetting(CHANGES_WIDTH, async () => (await readPanelWidth()) ?? CHANGES_WIDTH, savePanelWidth);
void useSavedWidth.load();

export const usePanelWidth = () => useSavedWidth()[0];

export function setPanelWidth(next: number) {
  void useSavedWidth.set(next);
}
