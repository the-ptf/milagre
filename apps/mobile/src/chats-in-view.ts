import type { Client } from "./client.ts";

const BEAT_MS = 10_000;

const shown = new Map<Client, Map<string, number>>();
const beats = new Map<Client, ReturnType<typeof setInterval>>();

function tell(client: Client) {
  const focused = [...(shown.get(client)?.keys() ?? [])];
  void client.call("computer:focus", [{ focused }]).catch(() => {});
  return focused.length;
}

/** Tells `client`'s computer that `chatKey` is on a screen, every 10 s, until the returned stop. Screens are counted, so a Chat shown on two screens at once stays in view until both stop. */
export function showChatInView(client: Client, chatKey: string, beatMs = BEAT_MS): () => void {
  const keys = shown.get(client) ?? new Map<string, number>();
  shown.set(client, keys);
  keys.set(chatKey, (keys.get(chatKey) ?? 0) + 1);
  tell(client);
  if (!beats.has(client))
    beats.set(
      client,
      setInterval(() => tell(client), beatMs),
    );
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    const count = keys.get(chatKey) ?? 0;
    if (count > 1) keys.set(chatKey, count - 1);
    else keys.delete(chatKey);
    if (tell(client) > 0) return;
    clearInterval(beats.get(client));
    beats.delete(client);
    shown.delete(client);
  };
}
