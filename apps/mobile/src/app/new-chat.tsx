import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { openChat } from "../tab-navigation";
import { savedHosts } from "../hosts-native";
import { useSession } from "../session";
import { pushStore } from "../push-native";
import { dictateWhenReady } from "../dictation-shortcut";
import { ErrorNotice, PageScroll, PillButton, useStyles } from "../ui";
import { SpinnerRing } from "../icons";

/** Opens a new Chat from a widget: in a Project, or one of its Worktrees, on a paired computer, dictating with `voice`. */
export default function NewChatLinkScreen() {
  const params = useLocalSearchParams<{ computer?: string; project?: string; worktree?: string; voice?: string }>();
  const session = useSession();
  const styles = useStyles();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!session.booted) return;
    let stopped = false;
    void (async () => {
      const forgotten = (await pushStore.read()).pending.some((item) => item.id === params.computer && item.forgotten);
      const host = forgotten ? undefined : (await savedHosts.list()).find((item) => item.id === params.computer);
      if (!host) throw new Error("This computer is no longer paired.");
      if (!params.project) throw new Error("This link has no Project.");
      if (session.client?.url !== host.id && !(await session.connect(host, false))) return;
      if (stopped) return;
      if (params.voice === "1") dictateWhenReady();
      const worktree = params.worktree && /^\d+$/.test(params.worktree) ? { worktreeId: params.worktree } : {};
      openChat({ pathname: "/chat", params: { projectPath: params.project, hostId: host.id, ...worktree } });
    })().catch((e: Error) => {
      if (!stopped) setError(e.message);
    });
    return () => {
      stopped = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- opens once per link; the session changing while it opens must not open it again
  }, [session.booted, params.computer, params.project, params.worktree, params.voice]);
  return (
    <>
      <Stack.Screen options={{ title: "New Chat" }} />
      <PageScroll>
        {error ? (
          <>
            <ErrorNotice message={error} />
            <PillButton title="Open computers" secondary onPress={() => router.replace("/")} />
          </>
        ) : (
          <View style={{ alignItems: "center", gap: 12, paddingTop: 24 }}>
            <SpinnerRing size={24} />
            <Text style={styles.muted}>Opening a new Chat…</Text>
          </View>
        )}
      </PageScroll>
    </>
  );
}
