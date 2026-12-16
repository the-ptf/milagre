import { useEffect, useState } from "react";
import { useLocalSearchParams } from "expo-router";
import { LinkScreen } from "../link-screen";
import { connectLinkedComputer } from "../linked-computer";
import { openChat } from "../tab-navigation";
import { useSession } from "../session";
import { dictateWhenReady } from "../dictation-shortcut";

/** Opens a new Chat from a widget: in a Project, or one of its Worktrees, on a paired computer, dictating with `voice`. */
export default function NewChatLinkScreen() {
  const params = useLocalSearchParams<{ computer?: string; project?: string; worktree?: string; voice?: string }>();
  const session = useSession();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!session.booted) return;
    let stopped = false;
    void (async () => {
      if (!params.project) throw new Error("This link has no Project.");
      const host = await connectLinkedComputer(session, params.computer);
      if (!host || stopped) return;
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
  return <LinkScreen title="New Chat" opening="Opening a new Chat…" error={error} />;
}
