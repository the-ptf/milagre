import { useCallback, useState } from "react";
import {
  LINEAR_HINT,
  LINEAR_MOVE_TO_STARTED_HINT,
  LINEAR_MOVE_TO_STARTED_TITLE,
  LINEAR_TITLE,
  linearReadOnlyHint,
  linearStatusLine,
  linearWorkspaceLine,
  linearWorkspaces,
  type LinearStatus,
} from "@milagre/shared/linear";
import { Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { useSession } from "./session";
import { InlineError, Toggle, useStyles } from "./ui";

export function LinearSection() {
  const styles = useStyles();
  const session = useSession();
  const [linear, setLinear] = useState<{
    enabled: boolean;
    moveToStarted: boolean;
    status: LinearStatus;
  } | null>(null);
  const [linearError, setLinearError] = useState("");
  useFocusEffect(
    useCallback(() => {
      const client = session.client;
      if (!client) return;
      let live = true;
      Promise.all([client.call<{ enabled: boolean; moveToStarted?: boolean }>("linear:enabled:read", []), client.call<LinearStatus>("linear:status", [])]).then(
        ([value, status]) =>
          live &&
          setLinear(
            value && status
              ? {
                  enabled: value.enabled === true,
                  moveToStarted: value.moveToStarted !== false,
                  status,
                }
              : null,
          ),
        () => live && setLinear(null),
      );
      return () => {
        live = false;
      };
    }, [session.client]),
  );
  async function change(field: "enabled" | "moveToStarted", next: boolean) {
    const client = session.client;
    if (!client || !linear) return;
    setLinearError("");
    setLinear({ ...linear, [field]: next });
    try {
      const saved = await client.call<Record<typeof field, boolean>>(field === "enabled" ? "linear:enabled:save" : "linear:move-to-started:save", [next]);
      setLinear((current) => current && { ...current, [field]: saved[field] });
    } catch (failure) {
      setLinear((current) => current && { ...current, [field]: !next });
      setLinearError(failure instanceof Error ? failure.message : "Could not change this setting.");
    }
  }
  if (!session.client) return <Text style={styles.caption}>Connect to a computer to change its Linear connection.</Text>;
  if (linear === null) return <Text style={styles.caption}>This computer has no Linear connection to show.</Text>;
  return (
    <View style={{ gap: 8 }}>
      <View style={[styles.card, { gap: 4 }]}>
        <Toggle title={LINEAR_TITLE} selected={linear.enabled} onPress={() => void change("enabled", !linear.enabled)} />
        <Text style={styles.caption}>{LINEAR_HINT}</Text>
        {linear.enabled &&
          (linearWorkspaces(linear.status).length ? (
            linearWorkspaces(linear.status).map((workspace) => (
              <Text key={workspace.id} style={styles.caption}>
                {`Connected to ${linearWorkspaceLine(workspace)}` +
                  (linear.moveToStarted && workspace.canWrite === false ? `. ${linearReadOnlyHint("phone")}` : "")}
              </Text>
            ))
          ) : (
            <Text style={styles.caption}>{linearStatusLine(linear.status, "phone")}</Text>
          ))}
        {linear.enabled && linear.status.connected && (
          <>
            <Toggle title={LINEAR_MOVE_TO_STARTED_TITLE} selected={linear.moveToStarted} onPress={() => void change("moveToStarted", !linear.moveToStarted)} />
            <Text style={styles.caption}>{LINEAR_MOVE_TO_STARTED_HINT}</Text>
          </>
        )}
        <InlineError message={linearError} />
      </View>
    </View>
  );
}
