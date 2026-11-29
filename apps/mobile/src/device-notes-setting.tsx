import { useCallback, useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { DEVICE_NOTES_DESCRIPTION, DEVICE_NOTES_LABEL } from "@milagre/shared/device-notes";
import type { Client } from "./client";
import { useSession } from "./session";
import { useTheme } from "./theme";
import { Toggle, useStyles } from "./ui";

/** Settings › Chat: the connected computer's Device notes switch, hidden until it answers. */
export function DeviceNotesSetting() {
  const styles = useStyles();
  const { colors } = useTheme();
  const session = useSession();
  const [deviceNotes, setDeviceNotes] = useState<boolean | null>(null);
  const [deviceNotesError, setDeviceNotesError] = useState("");
  const [deviceNotesSaving, setDeviceNotesSaving] = useState(false);
  const [deviceNotesClient, setDeviceNotesClient] = useState(session.client);
  if (deviceNotesClient !== session.client) {
    setDeviceNotesClient(session.client);
    setDeviceNotes(null);
    setDeviceNotesError("");
    setDeviceNotesSaving(false);
  }
  const deviceNotesScope = useRef<{ client: Client; saving: boolean; revision: number } | null>(null);
  useEffect(() => {
    const client = session.client;
    deviceNotesScope.current = client ? { client, saving: false, revision: 0 } : null;
    return () => {
      deviceNotesScope.current = null;
    };
  }, [session.client]);
  useFocusEffect(
    useCallback(() => {
      const client = session.client;
      if (!client) return;
      let live = true;
      const scope = deviceNotesScope.current;
      if (scope && scope.client === client && !scope.saving) {
        const revision = ++scope.revision;
        const current = () => live && deviceNotesScope.current === scope && scope.revision === revision;
        client.call<{ enabled: boolean } | null>("device-notes:read", []).then(
          (value) => current() && setDeviceNotes(value ? value.enabled === true : null),
          () => current() && setDeviceNotes(null),
        );
      }
      return () => {
        live = false;
      };
    }, [session.client]),
  );
  if (!session.client || deviceNotesClient !== session.client || deviceNotes === null) return null;
  return (
    <View style={[styles.card, { gap: 4 }]}>
      <Toggle
        title={DEVICE_NOTES_LABEL}
        selected={deviceNotes}
        disabled={deviceNotesSaving}
        onPress={() => {
          const scope = deviceNotesScope.current;
          if (!scope || scope.client !== session.client || scope.saving) return;
          scope.saving = true;
          ++scope.revision;
          const next = !deviceNotes;
          setDeviceNotesSaving(true);
          setDeviceNotesError("");
          scope.client.call<{ enabled: boolean }>("device-notes:save", [next]).then(
            (value) => {
              if (deviceNotesScope.current !== scope) return;
              scope.saving = false;
              setDeviceNotesSaving(false);
              setDeviceNotes(value.enabled === true);
            },
            (error: Error) => {
              if (deviceNotesScope.current !== scope) return;
              scope.saving = false;
              setDeviceNotesSaving(false);
              setDeviceNotesError(error.message || "Could not change this setting.");
            },
          );
        }}
      />
      <Text style={styles.caption}>{DEVICE_NOTES_DESCRIPTION}</Text>
      {!!deviceNotesError && <Text style={[styles.caption, { color: colors.redInk }]}>{deviceNotesError}</Text>}
    </View>
  );
}
