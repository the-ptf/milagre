import { isLinkScopeKey } from "@milagre/shared/chat-scopes";
import type { SentFrom } from "@milagre/shared/model";
import type { OutboxItem } from "@milagre/shared/outbox";
import type { OutboxTransport } from "@milagre/shared/outbox-delivery";
import type { Client, OpenProject } from "./client";

type OutboxClient = Pick<Client, "open" | "call" | "chatLists" | "upload">;

export function phoneOutboxTransport(client: OutboxClient, item: OutboxItem, sentFrom: SentFrom): OutboxTransport {
  const link = isLinkScopeKey(item.owner);
  let snapshot: Promise<OpenProject["state"]> | undefined;
  const whole = () => (snapshot ??= client.open(item.owner).then((opened) => opened.project.state));
  return {
    open: async () => {
      if (link) await whole();
      else await client.call("project:open", [item.owner]);
    },
    chats: async () => {
      if (link) return whole();
      let listed;
      try {
        listed = (await client.chatLists([item.owner]))[item.owner];
      } catch (error) {
        if ((error as { code?: string }).code === "unsupported") return whole();
        throw error;
      }
      if (!listed || !("project" in listed)) throw new Error((listed && "error" in listed && listed.error) || "This Project's Chats couldn't be read.");
      return listed.project.state;
    },
    receipt: (id) => client.call("chat:send-status", [item.owner, id]),
    create: (request) => client.call<{ project: OpenProject; worktreeId: number }>("worktree:create", [request]),
    upload: (name, base64) => client.upload(item.owner, name, base64),
    send: (request) => client.call("chat:send", [{ ...request, sentFrom }]),
    sendLink: (request) => client.call("link:send", [{ ...request, sentFrom }]),
  };
}
