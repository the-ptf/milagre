import { useState } from "react";
import { Linking, Pressable, Text, View } from "react-native";
import type { ChatDocument, ChatDocumentTarget, ChatDocumentsListing } from "@milagre/shared/chat-documents";
import type { Client } from "./client";
import { Delete02Icon, PencilEdit01Icon } from "./icon-data";
import { lineHeight, type } from "./design-tokens";
import { useTheme } from "./theme";
import { useRpc } from "./use-rpc";
import { ErrorNotice, Field, IconButton, PillButton, pressStyle, useStyles } from "./ui";
import { ChoiceRow } from "./primitives/choice-row";
import { promptText } from "./text-prompt";
import { attachableUrl, documentLabel, documentsWarning } from "./chat-documents";
import { openSettingsPage } from "./tab-navigation";

type Call = (method: "attach" | "detach" | "set-note", extra: Record<string, unknown>) => Promise<boolean>;

function DocumentRow({ document, blocked, busy, call }: { document: ChatDocument; blocked: boolean; busy: boolean; call: Call }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const label = documentLabel(document);
  const locked = blocked || busy;
  const editNote = async () => {
    const note = await promptText("Note", { message: "Tell the agent when this Document matters.", value: document.note ?? "" });
    if (note !== null) await call("set-note", { url: document.url, note });
  };
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Pressable
        style={({ pressed }) => [{ flex: 1, paddingVertical: 8, gap: 2 }, pressStyle({ pressed })]}
        accessibilityRole="link"
        accessibilityLabel={`Open ${label} in Notion`}
        onPress={() => void Linking.openURL(document.url).catch(() => {})}
      >
        <Text numberOfLines={2} style={{ color: colors.accentInk, fontSize: type.body, lineHeight: lineHeight.body }}>
          {label}
        </Text>
        {!!document.note && (
          <Text numberOfLines={3} style={styles.muted}>
            {document.note}
          </Text>
        )}
        {document.access === false && (
          <Text style={{ color: colors.orangeInk, fontSize: type.caption1, lineHeight: lineHeight.caption1 }}>Notion has no access to this page.</Text>
        )}
      </Pressable>
      <IconButton label={`Edit note for ${label}`} icon={PencilEdit01Icon} size={40} disabled={locked} onPress={() => void editNote()} />
      <IconButton label={`Remove ${label}`} icon={Delete02Icon} size={40} disabled={locked} onPress={() => void call("detach", { url: document.url })} />
    </View>
  );
}

export function ChatDocumentsList({ client, target, blocked = null }: { client: Client | null; target: ChatDocumentTarget; blocked?: string | null }) {
  const styles = useStyles();
  const { data, error: loadError, loading, refresh } = useRpc<ChatDocumentsListing>(client, "chat-documents:list", [target]);
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("");
  const [picked, setPicked] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const call: Call = async (method, extra) => {
    if (!client) return false;
    setBusy(true);
    setError("");
    try {
      await client.call<ChatDocumentsListing>(`chat-documents:${method}`, [{ ...target, ...extra }]);
      refresh();
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not change the Documents.");
      return false;
    } finally {
      setBusy(false);
    }
  };
  const warning = documentsWarning(data);
  const full = !!data && data.documents.length >= data.limit;
  const connectors = data?.connectors ?? [];
  const connectorId = picked ?? connectors[0]?.id;
  const ready = !!attachableUrl(url) && !blocked && !busy && !full && connectors.length > 0;
  const failure = error || loadError;
  const attach = async () => {
    const done = await call("attach", { url, ...(note.trim() ? { note: note.trim() } : {}), ...(connectors.length > 1 ? { connectorId } : {}) });
    if (done) {
      setUrl("");
      setNote("");
    }
  };
  return (
    <View style={{ gap: 12 }}>
      {!!blocked && <Text style={styles.muted}>{blocked}</Text>}
      {!!failure && <ErrorNotice message={failure} retry={error ? undefined : refresh} retryTitle="Retry" />}
      {!client || (loading && !data) ? <Text style={styles.muted}>Loading Documents…</Text> : null}
      {!!data && !data.documents.length && <Text style={styles.muted}>No Documents attached yet.</Text>}
      {data?.documents.map((document) => (
        <DocumentRow key={document.url} document={document} blocked={!!blocked} busy={busy} call={call} />
      ))}
      {!!data?.inherited.length && (
        <View style={{ gap: 4 }}>
          <Text style={styles.label}>From the Named Link</Text>
          {data.inherited.map((document) => (
            <Pressable
              key={document.url}
              accessibilityRole="link"
              accessibilityLabel={`Open ${documentLabel(document)} in Notion`}
              style={({ pressed }) => [{ paddingVertical: 8, gap: 2 }, pressStyle({ pressed })]}
              onPress={() => void Linking.openURL(document.url).catch(() => {})}
            >
              <Text numberOfLines={2} style={styles.muted}>
                {documentLabel(document)}
              </Text>
              {!!document.note && (
                <Text numberOfLines={3} style={styles.caption}>
                  {document.note}
                </Text>
              )}
            </Pressable>
          ))}
        </View>
      )}
      {!!warning && (
        <View style={{ gap: 8 }}>
          <Text style={styles.muted}>{warning}</Text>
          <PillButton title="Open Connectors" variant="secondary" size="small" onPress={() => openSettingsPage("/mcp")} style={{ alignSelf: "flex-start" }} />
        </View>
      )}
      <Text style={styles.label}>Attach Notion page</Text>
      {connectors.length > 1 && (
        <View accessibilityRole="radiogroup" accessibilityLabel="Notion connector">
          {connectors.map((connector) => (
            <ChoiceRow key={connector.id} title={connector.name} selected={connector.id === connectorId} onPress={() => setPicked(connector.id)} />
          ))}
        </View>
      )}
      <Field label="Notion URL" value={url} onChangeText={setUrl} placeholder="https://www.notion.so/…" keyboardType="url" editable={!blocked && !busy} />
      <Field
        label="Note for the agent"
        value={note}
        onChangeText={setNote}
        placeholder="When it matters (optional)"
        autoCapitalize="sentences"
        editable={!blocked && !busy}
      />
      {full && <Text style={styles.muted}>{`${data.limit} Documents is the most. Remove one first.`}</Text>}
      <PillButton title="Attach Notion page" loading={busy} disabled={!ready} onPress={() => void attach()} />
    </View>
  );
}
