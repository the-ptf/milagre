import { preferenceStorage as localStorage } from "./preference-storage.ts";
import { useState, useEffect, useCallback } from "react";
import { effortCopy, effortFor, type EffortLevel, type ModelCapability, type PermissionMode } from "../model";
import { readComposerPreferences, saveComposerPreferences, type ComposerPreferences } from "./composer-preferences";
import { useTaskTurn } from "./orchestrator-store";
import { getSettings, updateSettings } from "./settings";

export function useComposerPreferences(chatKey: string) {
  const [prefs, setPrefs] = useState<Record<string, ComposerPreferences>>(() => readComposerPreferences(localStorage));

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === "milagre.composer-preferences") {
        setPrefs(readComposerPreferences(localStorage));
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const updatePrefs = useCallback((patch: Partial<ComposerPreferences>, key: string) => {
    setPrefs((prev) => {
      const current = prev[key] ?? {};
      const next = { ...prev, [key]: { ...current, ...patch } };
      // the native store directly), which this read-modify-write would otherwise drop.
      localStorage.forget("milagre.composer-preferences");
      saveComposerPreferences(localStorage, key, patch);
      return next;
    });
  }, []);

  const current = prefs[chatKey] ?? {};
  const isNew = chatKey.endsWith("#new");

  const startedWith = useTaskTurn(chatKey).effort as EffortLevel | null;
  const effort = current.effort ?? startedWith ?? newChatEffort();
  const ultracode = current.ultracode ?? newChatUltracode();
  const fastMode = current.fastMode ?? localStorage.getItem("milagre.fastMode") === "on";
  const permissionMode = current.permissionMode ?? getSettings().defaultPermissionMode;

  const setEffort = useCallback(
    (level: EffortLevel) => {
      if (isNew) localStorage.setItem("milagre.effort", level);
      updatePrefs({ effort: level }, chatKey);
    },
    [chatKey, updatePrefs, isNew],
  );

  const setUltracode = useCallback(
    (on: boolean) => {
      if (isNew) localStorage.setItem("milagre.ultracode", on ? "on" : "off");
      updatePrefs({ ultracode: on }, chatKey);
    },
    [chatKey, updatePrefs, isNew],
  );

  const setFastMode = useCallback(
    (on: boolean) => {
      if (isNew) localStorage.setItem("milagre.fastMode", on ? "on" : "off");
      updatePrefs({ fastMode: on }, chatKey);
    },
    [chatKey, updatePrefs, isNew],
  );

  const setPermissionMode = useCallback(
    (mode: PermissionMode) => {
      if (isNew) updateSettings({ defaultPermissionMode: mode });
      updatePrefs({ permissionMode: mode }, chatKey);
    },
    [chatKey, updatePrefs, isNew],
  );

  return {
    effort,
    setEffort,
    ultracode,
    setUltracode,
    fastMode,
    setFastMode,
    permissionMode,
    pickedPermissionMode: current.permissionMode,
    setPermissionMode,
  };
}

function newChatEffort(): EffortLevel {
  return (localStorage.getItem("milagre.effort") as EffortLevel | null) ?? "high";
}

function newChatUltracode(): boolean {
  return localStorage.getItem("milagre.ultracode") === "on";
}

/** What the model button of the new Chat at `chatKey` shows after the model's name: "Ultra", the effort it runs at, or nothing. */
export function newChatEffortLabel(capability: ModelCapability, chatKey: string): string | undefined {
  const saved = readComposerPreferences(localStorage)[chatKey] ?? {};
  if (capability.ultracode && (saved.ultracode ?? newChatUltracode())) return "Ultra";
  const level = effortFor(capability, saved.effort ?? newChatEffort());
  return level ? effortCopy(level).name : undefined;
}
