import * as SecureStore from "expo-secure-store";
import { File, Paths } from "expo-file-system";
import {
  parseChatList,
  parseCompactButtonDisplay,
  parseToolCallDisplay,
  type ChatList,
  type CompactButtonDisplay,
  type ToolCallDisplay,
} from "@milagre/shared/chat-display";
import { dictationLanguage, speechModelFor, dictationFixModel, type DictationFixModel } from "@milagre/shared/dictation";
import { parseDictationAction, type DictationActionPreference } from "@milagre/shared/voice-dictation";
import { createChatDefaultsStore } from "./chat-defaults-store";
import { fleetHosts } from "./fleet-native";
import { createHostsStore, type SavedHost } from "./hosts-store";
import { applyFleetChoices, createFleetChoices, unpairedFleetHosts } from "./fleet-choices";
import { createNavigationStore } from "./navigation-store";
import { createProjectOrderStore } from "./project-order-store";
import { createFoldedProjectsStore } from "./folded-projects-store";
import { createChatPinsStore } from "./chat-pins-store";
import { createHiddenProjectsStore } from "./hidden-projects-store";
import { createProviderUpdateDismissals } from "./provider-update-dismissals";

import { cacheSecureStore } from "./secure-store-keys";
import { useEffect, useMemo, useSyncExternalStore } from "react";

const storage = cacheSecureStore({
  getItemAsync: SecureStore.getItemAsync,
  setItemAsync: (key, value) => SecureStore.setItemAsync(key, value, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }),
  deleteItemAsync: SecureStore.deleteItemAsync,
});

export const savedProjectOrder = createProjectOrderStore(storage);
export const savedHiddenProjects = createHiddenProjectsStore({
  getItemAsync(key) {
    const file = new File(Paths.document, key);
    return file.exists ? file.text() : storage.getItemAsync(key);
  },
  async setItemAsync(key, value) {
    const temp = new File(Paths.document, `${key}.tmp`);
    temp.create({ overwrite: true });
    await temp.write(value);
    await temp.move(new File(Paths.document, key), { overwrite: true });
  },
});
const snoozeKey = "milagre.computer-update-snoozes";
export const savedUpdateSnoozes = {
  load: () => storage.getItemAsync(snoozeKey),
  save: (value: string) => storage.setItemAsync(snoozeKey, value),
};
export const savedProviderUpdateDismissals = createProviderUpdateDismissals(storage);
export const savedFoldedProjects = createFoldedProjectsStore(storage);
export const savedChatPins = createChatPinsStore(storage);
export const savedNavigation = createNavigationStore(storage);
const independentHosts = createHostsStore(storage);
const fleetChoices = createFleetChoices(storage);
async function isIndependent(id: string) {
  return (await independentHosts.list()).some((host) => host.id === id);
}
export const savedHosts = {
  ...independentHosts,
  async list(): Promise<SavedHost[]> {
    const [legacy, shared, choices] = await Promise.all([independentHosts.list(), fleetHosts().catch(() => []), fleetChoices.read()]);
    return [...legacy, ...applyFleetChoices(unpairedFleetHosts(shared, legacy), choices)];
  },
  async rename(id: string, name: string) {
    if (await isIndependent(id)) return independentHosts.rename(id, name);
    const trimmed = name.trim();
    if (!trimmed) throw new Error("Give this computer a name.");
    await fleetChoices.update(id, { name: trimmed.slice(0, 80) });
  },
  async setHidden(id: string, hidden: boolean) {
    if (await isIndependent(id)) return independentHosts.setHidden(id, hidden);
    await fleetChoices.update(id, { hidden });
  },
  async forget(id: string) {
    await independentHosts.forget(id);
    await fleetChoices.update(id, { forgotten: true });
  },
  restoreFleet: (id: string) => fleetChoices.update(id, { forgotten: false }),
};
export const savedChatDefaults = createChatDefaultsStore(storage);
export const useChatDefaultsVersion = () => useSyncExternalStore(savedChatDefaults.subscribe, savedChatDefaults.version);

export function useChatTarget(hostId: string, projectPath: string, enabled: boolean) {
  const version = useChatDefaultsVersion();
  useEffect(() => {
    if (enabled && hostId && projectPath) void savedChatDefaults.loadTarget(hostId, projectPath);
  }, [enabled, hostId, projectPath]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the version tracks synchronous reads of the hydrated store
  return useMemo(() => savedChatDefaults.readTarget(hostId, projectPath), [version, hostId, projectPath]);
}

const preferences = cacheSecureStore(SecureStore);
const permissionKey = "milagre.permission.v1";
const MODES = new Set(["ask", "auto", "full"]);
export async function readPermission(): Promise<"ask" | "auto" | "full" | null> {
  try {
    const value = await preferences.getItemAsync(permissionKey);
    return value && MODES.has(value) ? (value as "ask" | "auto" | "full") : null;
  } catch {
    return null;
  }
}
const muriloModeKey = "milagre.murilo-mode.v1";
const toolCallDisplayKey = "milagre.tool-call-display.v1";
export async function readToolCallDisplay(): Promise<ToolCallDisplay> {
  try {
    const saved = await preferences.getItemAsync(toolCallDisplayKey);
    return parseToolCallDisplay(saved, saved !== "compact" && saved !== "full" && (await preferences.getItemAsync(muriloModeKey)) === "on");
  } catch {
    return "compact";
  }
}
export async function saveToolCallDisplay(display: ToolCallDisplay) {
  try {
    await preferences.setItemAsync(toolCallDisplayKey, display);
  } catch {}
}
const chatListKey = "milagre.chat-list.v1";
export async function readChatList(): Promise<ChatList> {
  try {
    return parseChatList(await preferences.getItemAsync(chatListKey));
  } catch {
    return "list";
  }
}
export async function saveChatList(mode: ChatList) {
  try {
    await preferences.setItemAsync(chatListKey, mode);
  } catch {}
}
const expandReasoningKey = "milagre.expand-reasoning.v1";
const showContextSizeKey = "milagre.show-context-size.v1";
const compactButtonDisplayKey = "milagre.compact-button-display.v1";
export async function readShowContextSize(): Promise<boolean> {
  try {
    return (await preferences.getItemAsync(showContextSizeKey)) !== "off";
  } catch {
    return true;
  }
}
export async function saveShowContextSize(on: boolean) {
  try {
    await preferences.setItemAsync(showContextSizeKey, on ? "on" : "off");
  } catch {}
}
export async function readCompactButtonDisplay(): Promise<CompactButtonDisplay> {
  try {
    return parseCompactButtonDisplay(await preferences.getItemAsync(compactButtonDisplayKey));
  } catch {
    return "threshold";
  }
}
export async function saveCompactButtonDisplay(value: CompactButtonDisplay) {
  try {
    await preferences.setItemAsync(compactButtonDisplayKey, value);
  } catch {}
}
export async function readExpandReasoning(): Promise<boolean> {
  try {
    return (await preferences.getItemAsync(expandReasoningKey)) === "on";
  } catch {
    return false;
  }
}
export async function saveExpandReasoning(on: boolean) {
  try {
    await preferences.setItemAsync(expandReasoningKey, on ? "on" : "off");
  } catch {}
}
const panelWidthKey = "milagre.ipad-panel-width.v1";
/** The width the iPad's docked right panel was dragged to; null until it has been. */
export async function readPanelWidth(): Promise<number | null> {
  try {
    const saved = Number(await preferences.getItemAsync(panelWidthKey));
    return Number.isFinite(saved) && saved > 0 ? saved : null;
  } catch {
    return null;
  }
}
export async function savePanelWidth(width: number) {
  try {
    await preferences.setItemAsync(panelWidthKey, String(Math.round(width)));
  } catch {}
}
const dictationFixUpKey = "milagre.dictation-fix-up.v1";
const dictationFixModelKey = "milagre.dictation-fix-model.v1";
export async function readDictationFixUp(): Promise<boolean> {
  try {
    return (await preferences.getItemAsync(dictationFixUpKey)) !== "off";
  } catch {
    return true;
  }
}
export async function saveDictationFixUp(on: boolean) {
  try {
    await preferences.setItemAsync(dictationFixUpKey, on ? "on" : "off");
  } catch {}
}
export async function readDictationFixModel(): Promise<DictationFixModel> {
  try {
    return dictationFixModel(await preferences.getItemAsync(dictationFixModelKey));
  } catch {
    return "auto";
  }
}
export async function saveDictationFixModel(model: DictationFixModel) {
  try {
    await preferences.setItemAsync(dictationFixModelKey, model);
  } catch {}
}
const dictationLanguageKey = "milagre.dictation-language.v1";
const dictationActionKey = "milagre.dictation-action.v1";
export async function readDictationAction(): Promise<DictationActionPreference> {
  try {
    return parseDictationAction(await preferences.getItemAsync(dictationActionKey));
  } catch {
    return "paste";
  }
}
export async function saveDictationAction(action: DictationActionPreference) {
  try {
    await preferences.setItemAsync(dictationActionKey, action);
  } catch {}
}
export async function readDictationLanguage(): Promise<string> {
  try {
    return dictationLanguage(await preferences.getItemAsync(dictationLanguageKey));
  } catch {
    return "auto";
  }
}
export async function saveDictationLanguage(language: string) {
  try {
    await preferences.setItemAsync(dictationLanguageKey, language);
  } catch {}
}
const dictationModelKey = "milagre.dictation-model.v1";
export async function readDictationModel(): Promise<string> {
  try {
    return speechModelFor("phone", await preferences.getItemAsync(dictationModelKey)).id;
  } catch {
    return speechModelFor("phone", undefined).id;
  }
}
export async function saveDictationModel(id: string) {
  try {
    await preferences.setItemAsync(dictationModelKey, id);
  } catch {}
}
const themeKey = "milagre.theme.v1";
export async function readThemeSettings(): Promise<string | null> {
  try {
    return await preferences.getItemAsync(themeKey);
  } catch {
    return null;
  }
}
export async function saveThemeSettings(raw: string) {
  try {
    await preferences.setItemAsync(themeKey, raw);
  } catch {}
}
export async function savePermission(mode: string) {
  try {
    await preferences.setItemAsync(permissionKey, mode);
  } catch {}
}

const internalBrowserKey = "milagre.internal-browser.v1";
export async function readInternalBrowser(): Promise<boolean> {
  try {
    return (await storage.getItemAsync(internalBrowserKey)) !== "off";
  } catch {
    return true;
  }
}
export async function saveInternalBrowser(on: boolean) {
  await storage.setItemAsync(internalBrowserKey, on ? "on" : "off");
}

const usageDisplayKey = "milagre.usage-display.v1";
export async function readUsageDisplay(): Promise<import("@milagre/shared/usage").UsageDisplay> {
  try {
    return (await preferences.getItemAsync(usageDisplayKey)) === "remaining" ? "remaining" : "used";
  } catch {
    return "used";
  }
}
export async function saveUsageDisplay(display: import("@milagre/shared/usage").UsageDisplay) {
  try {
    await preferences.setItemAsync(usageDisplayKey, display);
  } catch {}
}
