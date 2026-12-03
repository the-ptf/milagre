import { useEffect } from "react";
import { LOCAL_COMPUTER, computerOfKey } from "@milagre/shared/chat-scopes";
import { bridgeFor } from "./computer-bridge";
import { focusedOn, setFocusedChats } from "./focused-chat";
import { useComputerSettings } from "./use-computer";

const BEAT_MS = 10_000;

/** Tells each computer which of its Chats are in view, on every change and every 10 s, so its automatic part never stops them. This Mac hears it only with its own Computers switch on; a paired computer always does, since its switch is its own. */
export function useReportComputerFocus(keys: Array<string | null>) {
  const on = useComputerSettings(window.milagre).settings.enabled;
  const joined = keys.filter((key): key is string => Boolean(key)).join("\n");
  useEffect(() => {
    const chats = joined ? joined.split("\n") : [];
    setFocusedChats(chats);
    const computers = [...new Set([...(on ? [LOCAL_COMPUTER] : []), ...chats.map(computerOfKey).filter((id) => id !== LOCAL_COMPUTER)])];
    if (!computers.length) return;
    const tell = () => {
      for (const id of computers) void Promise.resolve(bridgeFor(id).reportComputerFocus?.({ focused: focusedOn(id) })).catch(() => {});
    };
    tell();
    const beat = window.setInterval(tell, BEAT_MS);
    return () => window.clearInterval(beat);
  }, [joined, on]);
}
