import { useLocalSearchParams } from "expo-router";
import { BrowserSheet } from "../browser";
import { useSession } from "../session";
import { TerminalDock, terminalPlaces } from "../terminal";
import { useChatTerminal } from "../workspace-terminal";
import { tabsAt } from "../workspace-tabs-kinds";
import { useNotePhoneTab, useWorkspaceTabs } from "../workspace-tabs-store";

export default function BrowserScreen() {
  const { hostId, chatId, url } = useLocalSearchParams<{ hostId?: string; chatId?: string; url?: string }>();
  const session = useSession();
  useNotePhoneTab(session, hostId, chatId);
  const [enabled] = useWorkspaceTabs();
  const project = enabled && session.client?.url === hostId ? session.snapshot?.project : undefined;
  const id = project && chatId?.startsWith(`${project.path}#`) ? Number(chatId.slice(project.path.length + 1)) : undefined;
  const drawer = useChatTerminal(id && hostId ? tabsAt(hostId, project, id, undefined) : null, project, chatId, false, session.client);
  return (
    <>
      <BrowserSheet hostId={hostId} chatId={chatId} url={url} />
      {drawer.terminalShown && drawer.terminalChatId && (
        <TerminalDock
          chatId={drawer.terminalChatId}
          {...drawer.creation}
          places={drawer.chat && terminalPlaces(drawer.chat)}
          open
          keyboard
          onClose={drawer.hideTerminal}
        />
      )}
    </>
  );
}
