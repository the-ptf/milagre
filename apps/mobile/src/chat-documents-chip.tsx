import { useState } from "react";
import { Text, View } from "react-native";
import { router } from "expo-router";
import type { ChatDocumentsListing } from "@milagre/shared/chat-documents";
import { BookOpen01Icon, Cancel01Icon } from "./icon-data";
import { lineHeight, radius, space, type } from "./design-tokens";
import { useSession } from "./session";
import { useTheme } from "./theme";
import { useRpc } from "./use-rpc";
import { StatusPill } from "./status-pill";
import { PillButton, IconButton } from "./ui";
import { documentCount, documentsBlockedReason, pastedDocumentUrl } from "./chat-documents";

type DocumentChat = { archived?: boolean; readOnlyReason?: string } | null | undefined;

function useDocumentListing(chatId: string) {
  const { client } = useSession();
  const rpc = useRpc<ChatDocumentsListing>(client, "chat-documents:list", [{ chatId }], true);
  return { client, ...rpc };
}

export function DocumentsChip({ chatId, chat }: { chatId: string; chat: DocumentChat }) {
  const { client, data } = useDocumentListing(chatId);
  if (!client) return null;
  const count = documentCount(data);
  const blocked = documentsBlockedReason(chat);
  return (
    <StatusPill
      label="Documents"
      count={count || undefined}
      icon={BookOpen01Icon}
      accessibilityLabel={count ? `Documents, ${count} attached` : "Documents"}
      onPress={() => router.push({ pathname: "/documents-sheet", params: { hostId: client.url, chatId, ...(blocked ? { blocked } : {}) } })}
    />
  );
}

export function DocumentPasteChip({ chatId, chat, draft }: { chatId: string; chat: DocumentChat; draft: string }) {
  const { colors } = useTheme();
  const { client, data, refresh } = useDocumentListing(chatId);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const url =
    data && client && !documentsBlockedReason(chat) && data.connectors.length > 0
      ? pastedDocumentUrl(draft, [...data.documents, ...data.inherited], dismissed)
      : null;
  if (!url || !client) return null;
  const attach = async () => {
    setBusy(true);
    try {
      await client.call("chat-documents:attach", [{ chatId, url }]);
      refresh();
    } catch {
      setDismissed((current) => [...current, url]);
    } finally {
      setBusy(false);
    }
  };
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: space.sm,
        backgroundColor: colors.field,
        borderRadius: radius.card,
        borderCurve: "continuous",
        paddingLeft: space.md,
      }}
    >
      <Text numberOfLines={1} style={{ flex: 1, color: colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
        Notion page in your message
      </Text>
      <PillButton title="Attach as Document" size="small" variant="tinted" loading={busy} onPress={() => void attach()} />
      <IconButton label="Dismiss" icon={Cancel01Icon} size={32} onPress={() => setDismissed((current) => [...current, url])} />
    </View>
  );
}
