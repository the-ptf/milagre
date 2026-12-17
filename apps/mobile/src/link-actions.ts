import { BubbleChatIcon } from "./icon-data.ts";
import type { CanvasLink } from "@milagre/shared/chat-links";
import type { Client } from "./client";
import { REMOVE_LINK, createChatLink, linkNoticeIsProblem, linkPickerChat, linkPickerItems, removeChatLink, type LinkChat } from "./chat-links";
import { showChoiceSheet } from "./choice-store";
import { confirm, confirmSheet } from "./confirm-store";
import { undoHistory } from "./undo-history";
import { refreshLinks, setLinks } from "./use-links";

export function linkWithChat({
  client,
  links,
  source,
  chats,
  notify,
}: {
  client: Client;
  links: readonly CanvasLink[];
  source: LinkChat;
  chats: readonly LinkChat[];
  notify: (notice: string) => void;
}) {
  showChoiceSheet({
    title: "Link with…",
    placeholder: "Search chats",
    emptyLabel: "No other chats to link.",
    icon: BubbleChatIcon,
    items: linkPickerItems(links, source, chats),
    onSelect: (id) => {
      const target = linkPickerChat(chats, id);
      if (target) void createLink(client, source, target, notify);
    },
  });
}

async function createLink(client: Client, source: LinkChat, target: LinkChat, notify: (notice: string) => void) {
  const result = await createChatLink({ call: client.call, source, target });
  if (result.links) setLinks(client, result.links);
  else void refreshLinks(client);
  const link = result.link;
  if (!link) return void (linkNoticeIsProblem(result.notice) && notify(result.notice));
  undoHistory.record({
    text: result.notice,
    kind: linkNoticeIsProblem(result.notice) ? "failed" : "done",
    place: "list",
    undoneText: "Link removed",
    undo: async () => {
      const removed = await removeChatLink(client.call, link.id);
      if (removed.links) setLinks(client, removed.links);
      else notify(removed.notice);
    },
  });
}

export async function removeLinkFromChat({
  client,
  ends,
  notify,
}: {
  client: Client;
  ends: readonly { link: CanvasLink; label: string }[];
  notify: (notice: string) => void;
}) {
  if (!ends.length) return;
  const linkId = await new Promise<string | null>((resolve) =>
    confirmSheet("Remove Link with…", undefined, [
      ...ends.map(({ link, label }) => ({ text: label, onPress: () => resolve(link.id) })),
      { text: "Cancel", style: "cancel" as const, onPress: () => resolve(null) },
    ]),
  );
  if (!linkId || !(await confirm(REMOVE_LINK.title, REMOVE_LINK.message, REMOVE_LINK.action))) return;
  const result = await removeChatLink(client.call, linkId);
  if (result.links) setLinks(client, result.links);
  else void refreshLinks(client);
  if (linkNoticeIsProblem(result.notice)) notify(result.notice);
}
