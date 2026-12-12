import type { Client } from "./client";
import { openChat } from "./tab-navigation";

/** Opens a new Chat without a Project on `client`'s computer, with `prefill` in the composer ready to send. */
export async function openHomeChat(client: Client, prefill: string) {
  const home = await client.chatsHome();
  if (!home) throw new Error("This computer can't start a Chat without a Project. Update Milagre on it.");
  const projectPath = home.exists ? home.path : (await client.ensureChatsHome()).path;
  openChat({ pathname: "/chat", params: { projectPath, hostId: client.url, prefill } });
}
