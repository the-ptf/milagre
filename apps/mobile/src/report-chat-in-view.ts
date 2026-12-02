import { useCallback } from "react";
import { useFocusEffect } from "expo-router";
import type { Client } from "./client.ts";
import { showChatInView } from "./chats-in-view";
import { useVisibleRunChatKeys } from "./visible-run-chats";

/** A Chat on this screen: its runs are read first, and the computer is told it is in view so its Terminals are never paused or stopped from under you. */
export function useChatInView(client: Client | null, chatKey: string | undefined) {
  useVisibleRunChatKeys(client, chatKey ? [chatKey] : []);
  useFocusEffect(useCallback(() => (client && chatKey ? showChatInView(client, chatKey) : undefined), [client, chatKey]));
}
