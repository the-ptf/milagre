import { useState } from "react";
import { View } from "react-native";
import { Archive02Icon, StopIcon } from "@hugeicons/core-free-icons";
import { agentsLive, stopAgents, type AgentEntry } from "@milagre/shared/agents-pill";
import type { AgentSession } from "@milagre/shared/model";
import { confirm, confirmSheet } from "./confirm-store";
import { Icon } from "./icons";
import { useSession } from "./session";
import { ListRow } from "./ui";

/** Stop and archive for the Agents pill's rows and footer on phone and iPad, against the parent Chat `chatKey`. */
export function useAgentActions(chatKey: string, chat: Pick<AgentSession, "id"> | null | undefined) {
  const session = useSession();
  const [busy, setBusy] = useState(false);
  const client = session.client;
  const path = session.snapshot?.project.path;
  const act = async (title: string, call: () => Promise<unknown>) => {
    if (!client) return;
    setBusy(true);
    try {
      await call();
    } catch (failure) {
      confirmSheet(title, failure instanceof Error ? failure.message : undefined, [{ text: "OK", style: "cancel" }]);
    } finally {
      setBusy(false);
    }
  };
  const stop = (entries: readonly AgentEntry[]) =>
    act("Couldn't stop it", () =>
      stopAgents(entries, {
        interrupt: (key) => client!.call("agent:interrupt", [key]),
        stopAdvisor: (id) => client!.call("advisor:stop", [chatKey, id]),
        stopSubagent: (id, whole) => client!.call("subagent:stop", [chatKey, id, whole]) as Promise<{ requiresSessionStop: boolean }>,
        confirmSessionStop: () =>
          confirm(
            "Stop this Chat's work?",
            "This provider cannot stop its subagents on their own. Stopping them also stops the Chat and its other running work.",
            "Stop all work",
          ),
      }),
    );
  const archive = (id?: string) =>
    act("Couldn't archive it", () =>
      chat && path
        ? client!.call(id ? "chat:archive-subagent" : "chat:archive-finished-subagents", id ? [path, chat.id, id, true] : [path, chat.id])
        : Promise.resolve(),
    );
  return { stop, archive, busy };
}

/** The open pill's footer: Archive finished, then Stop all N. */
export function AgentsFooter({ entries, actions }: { entries: readonly AgentEntry[]; actions: ReturnType<typeof useAgentActions> }) {
  const live = agentsLive(entries).length;
  const finished = entries.some((entry) => entry.type === "subagent" && !agentsLive([entry]).length);
  if (!live && !finished) return null;
  return (
    <View>
      {finished && (
        <ListRow
          title="Archive finished"
          leading={<Icon icon={Archive02Icon} tone="ink2" size={20} />}
          chevron={false}
          disabled={actions.busy}
          onPress={() => void actions.archive()}
        />
      )}
      {live > 0 && (
        <ListRow title={`Stop all ${live}`} icon={StopIcon} destructive chevron={false} disabled={actions.busy} onPress={() => void actions.stop(entries)} />
      )}
    </View>
  );
}
