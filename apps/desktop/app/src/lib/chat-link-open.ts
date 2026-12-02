import { findLinkedChat, parseChatLink, type ChatLocation } from "@milagre/shared/chat-link";
import { LOCAL_COMPUTER, qualifyKey } from "@milagre/shared/chat-scopes";

type Computer = { id: string; name: string };
/** This Mac's side of `milagre://chat` links: finding a link's Chat here, and hearing about links opened from outside the app. */
export type ChatLinkBridge = {
  locateChat: (request: { path: string; sessionId: number }) => Promise<ChatLocation>;
  onOpenChatLink: (callback: (link: string) => void) => () => void;
};
type Opener = {
  thisMac: string;
  computers: readonly Computer[];
  locate: (computerId: string, request: { path: string; sessionId: number }) => Promise<ChatLocation>;
  openChat: (chatKey: string) => void;
  notify: (message: string) => void;
};

export async function openChatLink(url: string, { thisMac, computers, locate, openChat, notify }: Opener) {
  let link;
  try {
    link = parseChatLink(url);
  } catch (error) {
    notify((error as Error).message);
    return;
  }
  if (!link) return;
  const found = await findLinkedChat(link, [{ id: LOCAL_COMPUTER, name: thisMac }, ...computers], (computer, request) => locate(computer.id, request));
  if ("error" in found) notify(found.error);
  else openChat(`${qualifyKey(found.computer.id, found.projectPath)}#${found.sessionId}`);
}
