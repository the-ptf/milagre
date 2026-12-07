import { useCallback, useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import {
  IMPORTED_TITLE,
  SIGN_IN_IMPORT_ON_PHONE,
  SIGN_INS_FOOTER,
  SIGN_INS_TITLE,
  SIGN_OUT,
  SIGNED_OUT,
  SIGNING_OUT,
  importedLine,
  importedProfiles,
  type BrowserSignIns,
  type ImportedProfile,
} from "@milagre/shared/browser-sign-ins";
import { useSession } from "./session";
import { useTheme } from "./theme";
import { ErrorNotice, pressStyle, useStyles } from "./ui";
import { hitSlopFor, lineHeight, space, type } from "./design-tokens";

export function BrowserSignInsSection() {
  const styles = useStyles();
  const session = useSession();
  const host = session.client ? session.hosts.find((saved) => saved.id === session.client?.url) : undefined;
  const macName = host?.name || session.hostName || "your computer";
  const [list, setList] = useState<BrowserSignIns["sessions"] | null>(null);
  const [imported, setImported] = useState<ImportedProfile[]>([]);
  const [error, setError] = useState("");
  useFocusEffect(
    useCallback(() => {
      const client = session.client;
      if (!client) return;
      let live = true;
      client.call<BrowserSignIns>("browser:sign-ins", []).then(
        (value) => {
          if (!live) return;
          setList(value.sessions);
          setImported(importedProfiles(value.imported));
        },
        () => live && setList(null),
      );
      return () => {
        live = false;
      };
    }, [session.client]),
  );
  if (!list) return null;
  return (
    <>
      <Text style={[styles.section, { marginTop: 24 }]}>{`${SIGN_INS_TITLE} on ${macName}`}</Text>
      <View style={[styles.card, { paddingVertical: 0, gap: 0 }]}>
        {list.map((item, index) => (
          <View key={item.id}>
            {index > 0 && <View style={styles.separator} />}
            <SignOutRow computerId={item.id} name={item.name ?? macName} onError={setError} />
          </View>
        ))}
      </View>
      <Text style={[styles.caption, { marginTop: 8, paddingHorizontal: 4 }]}>{SIGN_INS_FOOTER}</Text>
      {error ? <ErrorNotice message={error} /> : null}
      <Text style={[styles.section, { marginTop: 24 }]}>{IMPORTED_TITLE}</Text>
      {imported.length > 0 && (
        <View style={[styles.card, { paddingVertical: 0, gap: 0 }]}>
          {imported.map((item, index) => (
            <View key={item.from}>
              {index > 0 && <View style={styles.separator} />}
              <ImportedRow item={item} />
            </View>
          ))}
        </View>
      )}
      <Text style={[styles.caption, { marginTop: 8, paddingHorizontal: 4 }]}>{SIGN_IN_IMPORT_ON_PHONE}</Text>
    </>
  );
}

function ImportedRow({ item }: { item: ImportedProfile }) {
  const { colors } = useTheme();
  const [now] = useState(() => Date.now());
  return (
    <View style={{ minHeight: 52, justifyContent: "center", paddingVertical: space.sm }}>
      <Text numberOfLines={1} style={{ color: colors.ink, fontSize: type.body, lineHeight: lineHeight.body }}>
        {item.from}
      </Text>
      <Text numberOfLines={1} style={{ color: colors.ink3, fontSize: type.caption1, lineHeight: lineHeight.caption1 }}>
        {importedLine(item, now)}
      </Text>
    </View>
  );
}

function SignOutRow({ computerId, name, onError }: { computerId: string; name: string; onError: (message: string) => void }) {
  const session = useSession();
  const { colors } = useTheme();
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  useEffect(() => {
    if (state !== "done") return;
    const timer = setTimeout(() => setState("idle"), 3000);
    return () => clearTimeout(timer);
  }, [state]);
  async function signOut() {
    const client = session.client;
    if (!client) return;
    setState("busy");
    onError("");
    try {
      await client.call("browser:sign-ins:clear", [computerId]);
      setState("done");
    } catch (failure) {
      setState("idle");
      onError(failure instanceof Error ? failure.message : `Could not sign ${name} out.`);
    }
  }
  const label = state === "busy" ? SIGNING_OUT : state === "done" ? SIGNED_OUT : SIGN_OUT;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.lg, minHeight: 52 }}>
      <Text numberOfLines={1} style={{ flex: 1, color: colors.ink, fontSize: type.body, lineHeight: lineHeight.body }}>
        {name}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${SIGN_OUT}: ${name}`}
        accessibilityState={{ disabled: state !== "idle", busy: state === "busy" }}
        disabled={state !== "idle"}
        hitSlop={hitSlopFor(lineHeight.body)}
        onPress={() => void signOut()}
        style={({ pressed }) => pressStyle({ pressed })}
      >
        <Text style={{ color: state === "idle" ? colors.redInk : colors.ink3, fontSize: type.body, lineHeight: lineHeight.body }}>{label}</Text>
      </Pressable>
    </View>
  );
}
