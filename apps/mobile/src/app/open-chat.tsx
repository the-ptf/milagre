import { useEffect, useState } from "react";
import { useLocalSearchParams } from "expo-router";
import { LinkScreen } from "../link-screen";
import { openChat } from "../tab-navigation";
import { parseChatLink } from "@milagre/shared/chat-link";
import { createClient } from "../client";
import { savedHosts } from "../hosts-native";
import { useSession } from "../session";
import { relayRuntime } from "../relay-native";
import { pushStore } from "../push-native";
import { findChatOnPhone } from "../chat-link-open";

export default function OpenChatLinkScreen() {
  const params = useLocalSearchParams<{ project?: string; id?: string; computer?: string }>();
  const session = useSession();
  const [error, setError] = useState("");
  useEffect(() => {
    session.claimAutoOpen();
    if (!session.booted) return;
    let stopped = false;
    void (async () => {
      const query = (["project", "id", "computer"] as const).flatMap((key) =>
        params[key] === undefined ? [] : [`${key}=${encodeURIComponent(params[key] || "")}`],
      );
      const link = parseChatLink(`milagre://chat?${query.join("&")}`);
      if (!link) throw new Error("This Chat link has no Project path.");
      const forgotten = new Set((await pushStore.read()).pending.flatMap((item) => (item.forgotten ? [item.id] : [])));
      const hosts = (await savedHosts.list()).filter((host) => !forgotten.has(host.id));
      const found = await findChatOnPhone(link, hosts, (host, method, args) => createClient(host, fetch, 15000, relayRuntime).call(method, args));
      if ("error" in found) throw new Error(found.error);
      if (stopped) return;
      const opened = await session.openNotificationTarget(found.computer, found.projectPath, found.sessionId);
      if (!opened || stopped) return;
      openChat({ pathname: "/chat", params: { id: String(found.sessionId), projectPath: found.projectPath, hostId: found.computer.id } });
    })().catch((e) => {
      if (!stopped) setError(e.message);
    });
    return () => {
      stopped = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- opens once per link; the session changing while it opens must not open it again
  }, [session.booted, params.project, params.id, params.computer]);
  return <LinkScreen title="Open Chat" opening="Opening Chat…" error={error} />;
}
