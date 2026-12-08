import { useLocalSearchParams } from "expo-router";
import { ChatDocumentsSheet } from "../chat-documents-sheet";

export default function DocumentsScreen() {
  const { hostId, chatId, blocked } = useLocalSearchParams<{ hostId?: string; chatId?: string; blocked?: string }>();
  return <ChatDocumentsSheet key={`${hostId}:${chatId}`} hostId={hostId} chatId={chatId} blocked={blocked} />;
}
