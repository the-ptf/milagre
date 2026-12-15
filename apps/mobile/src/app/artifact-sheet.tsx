import { useEffect } from "react";
import { useLocalSearchParams } from "expo-router";
import { savedNavigation } from "../hosts-native";
import type { ChatLocation, OpenViewer } from "../navigation-store";
import { ArtifactSheet } from "../artifact";
import { DesignsSheet } from "../designs-sheet";
import { LibrarySheet } from "../library-sheet";

function chatOf(hostId: string | undefined, chatId: string | undefined): ChatLocation | null {
  const at = chatId?.lastIndexOf("#") ?? -1;
  const id = chatId ? Number(chatId.slice(at + 1)) : NaN;
  return hostId && chatId && at > 0 && Number.isSafeInteger(id) && id > 0 ? { hostId, projectPath: chatId.slice(0, at), chatId: id } : null;
}

function useRememberedViewer(chat: ChatLocation | null, viewer: OpenViewer | null) {
  const key = chat && viewer ? JSON.stringify([chat, viewer]) : "";
  useEffect(() => {
    if (!chat || !viewer) return;
    void savedNavigation.setViewer(chat, viewer);
    return () => void savedNavigation.setViewer(chat, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key holds both
  }, [key]);
}

export default function ArtifactScreen() {
  const { hostId, chatId, projectPath, id, version, chosen, kind, library, tab, comment, requestId } = useLocalSearchParams<{
    hostId?: string;
    chatId?: string;
    projectPath?: string;
    id?: string;
    version?: string;
    chosen?: string;
    kind?: string;
    library?: string;
    tab?: string;
    comment?: string;
    requestId?: string;
  }>();
  useRememberedViewer(
    library ? null : chatOf(hostId, chatId),
    id && !library ? { id, ...(kind === "html" ? { kind: "html" as const } : {}), ...(version ? { version } : {}) } : null,
  );
  if (library)
    return (
      <LibrarySheet
        key={`${hostId}:${chatId ?? projectPath}:library:${library}`}
        hostId={hostId}
        chatId={chatId}
        projectPath={projectPath}
        page={library}
        id={id}
      />
    );
  if (kind === "html")
    return <ArtifactSheet key={`${hostId}:${chatId}:${id}`} hostId={hostId} chatId={chatId} id={id} tab={tab} comment={comment} requestId={requestId} />;
  return (
    <DesignsSheet
      key={`${hostId}:${chatId}:${id}`}
      hostId={hostId}
      chatId={chatId}
      id={id}
      version={version}
      chosen={chosen}
      comment={comment}
      requestId={requestId}
    />
  );
}
