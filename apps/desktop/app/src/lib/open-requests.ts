import { useEffect, useRef } from "react";
import type { ChatLocation } from "@milagre/shared/chat-link";
import { LOCAL_COMPUTER } from "@milagre/shared/chat-scopes";
import { openChatLink, type ChatLinkBridge } from "./chat-link-open.ts";
import { readFleetSetting } from "./fleet-setting";
import { openFleetInvitation } from "./fleet-invitation";
import { useComputers } from "./computers.ts";
import { onOpenRequests } from "./design-library-page.ts";
import { ANGELO_NOTICE_CHAT } from "@milagre/shared/orchestrator";
import { requestOrchestratorPage } from "./orchestrator-store";

const linkBridge = () => window.milagre as typeof window.milagre & ChatLinkBridge;

/** Opens the Chats (or Angelo's conversation) asked for by notifications, the Designs page and `milagre://chat` links, and Link settings asked for by the page. */
export function useOpenRequests(
  openChat: (chatKey: string) => void,
  editLink: (linkId: string) => void,
  startDraft: (text: string) => unknown,
  notify: (message: string) => void,
  showFleet: () => void,
) {
  const computers = useComputers();
  const latest = useRef({ computers, openChat, editLink, startDraft, notify, showFleet });
  useEffect(() => {
    latest.current = { computers, openChat, editLink, startDraft, notify, showFleet };
  });
  useEffect(
    () =>
      onOpenRequests(
        window.milagre.onOpenChat,
        (key) => (key === ANGELO_NOTICE_CHAT ? requestOrchestratorPage() : latest.current.openChat(key)),
        (id) => latest.current.editLink(id),
        (text) => latest.current.startDraft(text),
      ),
    [],
  );
  useEffect(
    () =>
      linkBridge().onOpenChatLink(async (url) => {
        if (url.startsWith("milagre://fleet?")) {
          try {
            if (!(await readFleetSetting())) throw new Error("Turn on Fleet in Settings › Church on this device.");
            openFleetInvitation(url);
            latest.current.showFleet();
          } catch (e) {
            latest.current.notify((e as Error).message);
          }
          return;
        }
        void openChatLink(url, {
          thisMac: latest.current.computers.thisMac,
          computers: latest.current.computers.computers,
          locate: (computerId, request) =>
            computerId === LOCAL_COMPUTER
              ? linkBridge().locateChat(request)
              : window.milagre.computers.invoke<ChatLocation>(computerId, "chat:locate", [request]),
          openChat: (key) => latest.current.openChat(key),
          notify: (message) => latest.current.notify(message),
        });
      }),
    [],
  );
}
