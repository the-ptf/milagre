import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import type { TerminalProfiles } from "@milagre/shared/terminal";
import type { Client } from "./client";

export function useTerminalProfiles(source: Client | null, onChosen: () => void) {
  const [profileState, setProfileState] = useState<{ source: Client; profiles: TerminalProfiles } | null>(null);
  const profiles = profileState?.source === source ? profileState.profiles : null;
  const [savingSource, setSavingSource] = useState<Client | null>(null);
  const savingShell = source !== null && savingSource === source;
  const profileRevision = useRef(0);
  useEffect(() => {
    profileRevision.current++;
  }, [source]);
  useFocusEffect(
    useCallback(() => {
      if (!source) return;
      let disposed = false;
      const load = async () => {
        if (AppState.currentState !== "active") return;
        const revision = profileRevision.current;
        try {
          const next = await source.call<TerminalProfiles>("terminal:profiles", []);
          if (!disposed && revision === profileRevision.current) setProfileState({ source, profiles: next });
        } catch {}
      };
      void load();
      const timer = setInterval(load, 5000);
      return () => {
        disposed = true;
        clearInterval(timer);
      };
    }, [source]),
  );
  async function chooseShell(value: string) {
    if (!source) return;
    const revision = ++profileRevision.current;
    setSavingSource(source);
    try {
      const next = await source.call<TerminalProfiles>("terminal:setShell", [{ shell: value || null }]);
      if (revision === profileRevision.current) setProfileState({ source, profiles: next });
      onChosen();
    } catch (failure) {
      Alert.alert("Couldn't select a shell", failure instanceof Error ? failure.message : "Try again.");
    } finally {
      if (revision === profileRevision.current) setSavingSource(null);
    }
  }
  return { profiles, savingShell, chooseShell };
}
