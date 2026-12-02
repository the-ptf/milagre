import { useCallback } from "react";
import { useFocusEffect } from "expo-router";
import type { Client } from "./client.ts";
import { useVisibleRunChatKeys } from "./visible-run-chats";

const BEAT_MS = 10_000;

/** A Chat on this screen: its runs are read first, and the computer is told it is in view so its Terminals are never paused or stopped from under you. */
export function useChatInView(client: Client | null, chatKey: string | undefined) {
  useVisibleRunChatKeys(client, chatKey ? [chatKey] : []);
  useFocusEffect(
    useCallback(() => {
      if (!client || !chatKey) return;
      const tell = (focused: string[]) => void client.call("computer:focus", [{ focused }]).catch(() => {});
      tell([chatKey]);
      const timer = setInterval(() => tell([chatKey]), BEAT_MS);
      return () => {
        clearInterval(timer);
        tell([]);
      };
    }, [client, chatKey]),
  );
}
