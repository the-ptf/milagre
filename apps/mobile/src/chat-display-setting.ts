import * as SecureStore from "expo-secure-store";
import { deviceSetting, phoneSetting } from "./device-setting";
import type { ChatList, CompactButtonDisplay, ToolCallDisplay } from "@milagre/shared/chat-display";
import { speechModelFor, type DictationFixModel } from "@milagre/shared/dictation";
import type { DictationActionPreference } from "@milagre/shared/voice-dictation";
import {
  readChatList,
  readShowContextSize,
  readCompactButtonDisplay,
  saveShowContextSize,
  saveCompactButtonDisplay,
  readDictationLanguage,
  readDictationAction,
  readDictationFixUp,
  readDictationFixModel,
  readDictationModel,
  readExpandReasoning,
  readToolCallDisplay,
  saveChatList,
  saveDictationLanguage,
  saveDictationAction,
  saveDictationFixUp,
  saveDictationFixModel,
  saveDictationModel,
  saveExpandReasoning,
  saveToolCallDisplay,
} from "./hosts-native";

export const useToolCallDisplay = phoneSetting<ToolCallDisplay>("compact", readToolCallDisplay, saveToolCallDisplay);

export const useExpandReasoning = phoneSetting(false, readExpandReasoning, saveExpandReasoning);
export const useShowContextSize = phoneSetting(true, readShowContextSize, saveShowContextSize);
export const useCompactButtonDisplay = phoneSetting<CompactButtonDisplay>("threshold", readCompactButtonDisplay, saveCompactButtonDisplay);

export const useTitleFirst = deviceSetting("milagre.sidebar.title-first", false, (value) => value === "true", String);

export const useChatList = phoneSetting<ChatList>("list", readChatList, saveChatList);

export const useDictationLanguage = phoneSetting<string>("auto", readDictationLanguage, saveDictationLanguage);

export const useDictationModel = phoneSetting<string>(speechModelFor("phone", undefined).id, readDictationModel, saveDictationModel);

export const useDictationAction = phoneSetting<DictationActionPreference>("paste", readDictationAction, saveDictationAction);

export const useDictationEnabled = phoneSetting(
  true,
  async () => (await SecureStore.getItemAsync("milagre.dictation-enabled.v1").catch(() => null)) !== "off",
  (value) => SecureStore.setItemAsync("milagre.dictation-enabled.v1", value ? "on" : "off").catch(() => {}),
);

export const useDictationSymbols = phoneSetting(
  false,
  async () => (await SecureStore.getItemAsync("milagre.dictation-symbols.v1").catch(() => null)) === "on",
  (value) => SecureStore.setItemAsync("milagre.dictation-symbols.v1", value ? "on" : "off").catch(() => {}),
);

export const useDictationFixUp = phoneSetting(true, readDictationFixUp, saveDictationFixUp);

export const useDictationFixModel = phoneSetting<DictationFixModel>("auto", readDictationFixModel, saveDictationFixModel);
