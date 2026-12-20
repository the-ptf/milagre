import { View, Text } from "react-native";
import { LINK_CHAT_WORKTREES_TEXT } from "@milagre/shared/worktree-link";
import { RUN_WORKTREE_REMOVED_NOTE } from "@milagre/shared/routines";
import type { AgentSession } from "@milagre/shared/model";
import { LoadingLogo } from "./loading-logo";
import { ErrorNotice, PillButton, useStyles } from "./ui";

export function ChatTranscriptNotices({
  chat,
  busy,
  restore,
  empty,
  loading: reading,
  offline,
  pageError,
  retry,
  branchError,
  linked,
  newWorktree,
  base,
  worktreeName,
}: {
  chat?: AgentSession | null;
  busy: boolean;
  restore: () => void;
  empty: boolean;
  loading: boolean;
  offline?: boolean;
  pageError?: string;
  retry: () => void;
  branchError?: string;
  linked: boolean;
  newWorktree: boolean;
  base?: string;
  worktreeName?: string;
}) {
  const styles = useStyles();
  const loading = reading && (offline || chat?.summary?.count !== 0);
  return (
    <>
      {chat?.readOnlyReason ? (
        <View style={styles.card}>
          <Text style={styles.muted}>{chat.readOnlyReason}</Text>
        </View>
      ) : chat?.formerWorktree ? (
        <View style={styles.card}>
          <Text style={styles.muted}>{RUN_WORKTREE_REMOVED_NOTE}</Text>
        </View>
      ) : (
        chat?.archived && (
          <View style={styles.card}>
            <Text style={styles.muted}>This Chat is archived. Restore it to send a message.</Text>
            <PillButton title="Restore Chat" disabled={busy} onPress={restore} style={{ alignSelf: "flex-start" }} />
          </View>
        )
      )}
      {empty && !loading && !pageError && !offline && (
        <View style={{ paddingVertical: 48, alignItems: "center", gap: 8 }}>
          <Text style={styles.subtitle}>What are we working on?</Text>
          <Text style={[styles.muted, { textAlign: "center" }]}>
            {linked
              ? LINK_CHAT_WORKTREES_TEXT
              : newWorktree
                ? `Your agent starts in a new worktree from ${base || "the selected branch"} on your computer.`
                : `Your agent runs in ${worktreeName || "this Worktree"} on your computer.`}
          </Text>
        </View>
      )}
      {newWorktree && branchError && !base ? <ErrorNotice message={branchError} /> : null}
      {loading ? <LoadingLogo /> : null}
      {pageError && !offline ? <ErrorNotice message={`Could not load this Chat: ${pageError}`} retry={retry} /> : null}
    </>
  );
}
